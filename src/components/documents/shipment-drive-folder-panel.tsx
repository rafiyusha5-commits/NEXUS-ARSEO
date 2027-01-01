import { loadDocumentActions } from "@/lib/documents/load-actions";
import { selectAll } from "@/lib/supabase/select-all";
import { randomUUID } from "node:crypto";
import { ProcessingStatus } from "./processing-status";
import { loadProcessingClock } from "@/lib/documents/processing-clock";
import type { ProcessingReceipt } from "@/lib/documents/processing-status";
import { requireUser } from "@/lib/auth/access";
import { loadPermissions } from "@/lib/permissions";
import { shipmentDriveGateway } from "@/lib/google/shipment-gateway";
import { shipmentDrive } from "@/lib/google/drive-server";
import { bindShipmentDriveFolder, checkShipmentDriveFolder, importShipmentDriveFile, importShipmentDriveFiles, checkShipmentDriveContent, linkShipmentDriveDocument } from "@/app/shipments/drive-folder-actions";
import { suggestDocumentType, suggestTransportNumber } from "@/lib/google/document-classify";
import { folderTrucks } from "@/lib/document-extraction/document-truck";
import { reconcileSource, type VisibleDocument } from "@/lib/google/folder-reconciliation";
import { ShipmentDriveFolderView, type FolderBinding, type FolderFile } from "./shipment-drive-folder-view";

export async function ShipmentDriveFolderPanel({ shipmentId, initialFolder }: { shipmentId: string; initialFolder?: string }) {
  // The render's own client (requireUser is memoized per render): permissions the page already asked for are
  // answered without another round trip (src/lib/permissions.ts).
  const { supabase: session } = await requireUser();
  const serverNow = await loadProcessingClock();
  const required = ["shipments.view", "shipments.update", "documents.view", "documents.drive.view", "prices.purchase.view"] as const;
  const permissions = await loadPermissions(session, [...required, "documents.create", "documents.update"] as const);
  if (required.some(p => !permissions[p])) return null;
  let binding: FolderBinding | null = null;
  let files: FolderFile[] = [];
  let types: { id: string; code: string; name_ru: string }[] = [];
  let transports: { id: string; sequence_no: number }[] = [];
  let failed = false;
  let receipts: ProcessingReceipt[] = [];
  try {
    const db = await shipmentDriveGateway(session);
    const result = await db.from("shipment_drive_folders").select("folder_id,folder_name,checked_at").eq("shipment_id", shipmentId).maybeSingle();
    if (result.error) throw result.error;
    binding = result.data;
    const history = await db.from("shipment_drive_operations").select("id,kind,state,stage,started_at,updated_at,lease_until,finished_at,error_code").eq("shipment_id", shipmentId).order("started_at", { ascending: false }).limit(20);
    if (history.error) throw history.error;
    receipts = (history.data ?? []) as ProcessingReceipt[];
    if (binding) {
      await shipmentDrive().scopedReference(binding.folder_id, AbortSignal.timeout(12000));
      const [fileResult, typeResult, documentResult, versionResult, linkResult, reviewResult, transportResult, deletedResult] = await Promise.all([
        selectAll((from, to) => db.from("shipment_drive_files").select("file_id,name,path,mime_type,size,revision,present,imported_document_id,imported_revision,checked_revision,checked_checksum,verified_version_ids,first_seen_at").eq("shipment_id", shipmentId).order("path").order("file_id").range(from, to)),
        session.from("document_types").select("id,code,name_ru").eq("is_active", true).order("name_ru"),
        selectAll((from, to) => session.from("documents").select("id,title,document_type_id,status,current_version,original_filename").is("archived_at", null).neq("status", "rejected").order("id").range(from, to)),
        selectAll((from, to) => session.from("document_versions").select("id,document_id,version_number,checksum_sha256").eq("is_current", true).order("id").range(from, to)),
        selectAll((from, to) => session.from("document_links").select("document_id,id").eq("entity_type", "shipment").eq("entity_id", shipmentId).is("removed_at", null).order("id").range(from, to)),
        selectAll((from, to) => session.from("shipment_source_extractions").select("id,document_id,document_version_id,status,reviewed_at,shipment_transport_id").eq("shipment_id", shipmentId).neq("status", "superseded").order("id").range(from, to)),
        session.from("shipment_transports").select("id,sequence_no").eq("shipment_id", shipmentId).neq("status", "cancelled").order("sequence_no"),
        selectAll((from, to) => session.from("documents").select("id").not("archived_at", "is", null).order("id").range(from, to)),
      ]);
      if (fileResult.error || typeResult.error || documentResult.error || versionResult.error || linkResult.error || reviewResult.error || transportResult.error || deletedResult.error) throw new Error("Unavailable");
      transports = transportResult.data ?? [];
      types = typeResult.data ?? [];
      const documents: VisibleDocument[] = (documentResult.data ?? []).flatMap(d => {
        const version = versionResult.data?.find(v => v.document_id === d.id && v.version_number === d.current_version);
        const reviewed = version && linkResult.data?.some(l => l.document_id === d.id)
          && reviewResult.data?.some(r => r.document_id === d.id && r.document_version_id === version.id && r.status === "confirmed" && r.reviewed_at);
        return version ? [{ id: d.id, title: d.title, type: types.find(t => t.id === d.document_type_id)?.name_ru ?? "Документ",
          status: d.status, review: reviewed ? "Чтение текущей версии подтверждено для этой поставки" : "Нет доступного подтверждения чтения текущей версии для этой поставки",
          versionId: version.id, version: version.version_number, checksum: version.checksum_sha256, filename: d.original_filename }] : [];
      });
      const linkedIds = new Set((linkResult.data ?? []).map(l => l.document_id));
      const deletedIds = new Set((deletedResult.data ?? []).map(d => d.id as string));
      // The folder of a truck is the one its documents already belong to, whatever number the truck got in Nexus.
      const readingTrucks = new Map((reviewResult.data ?? []).map(row => [row.document_id as string, row.shipment_transport_id as string | null]));
      const trucks = folderTrucks((fileResult.data ?? []).map(file => ({ path: file.path, plateTruck: null,
        knownTruck: transports.find(item => item.id === readingTrucks.get(file.imported_document_id ?? ""))?.id ?? null })), transports);
      files = (fileResult.data ?? []).map(file => {
        const hint = suggestDocumentType(file.path, file.name);
        const type = hint && types.find(item => item.code === hint.code);
        const truck = suggestTransportNumber(file.path);
        return { ...reconcileSource(file, documents, linkedIds, deletedIds), mime_type: file.mime_type, first_seen_at: file.first_seen_at, operation_id: randomUUID(),
          suggested: type ? { id: type.id, name: type.name_ru, reason: hint.reason } : null,
          truck: truck ? { number: truck, id: trucks.get(truck) ?? null } : null };
      });
    }
  } catch { failed = true; }
  if (failed) return <section className="panel admin-section" id="drive-folder"><h2>Папка Google Drive</h2><p role="status">Привязка Drive сейчас недоступна. Проверьте настройку подключения и доступ к папке. Сохранённые документы Nexus доступны в обычном списке.</p></section>;
  const documentActions = await loadDocumentActions(session, files.flatMap(file => [file.imported_document_id, ...(file.candidates ?? []).map(candidate => candidate.id)]));
  return <>{binding && initialFolder && initialFolder !== `https://drive.google.com/drive/folders/${binding.folder_id}` && <p role="alert" className="login-error">У этой поставки уже другая папка. Привязка не заменена; ниже показана сохранённая папка. Проверьте выбор поставки до загрузки файлов.</p>}<ProcessingStatus receipts={receipts} serverNow={serverNow}/><ShipmentDriveFolderView documentActions={documentActions} initialFolder={initialFolder} operationId={randomUUID()} shipmentId={shipmentId} binding={binding} files={files} types={types} transports={transports} canImport={permissions["documents.create"] && permissions["documents.update"]} actions={{ bind: bindShipmentDriveFolder, scan: checkShipmentDriveFolder, upload: importShipmentDriveFile, uploadMany: importShipmentDriveFiles, check: checkShipmentDriveContent, link: linkShipmentDriveDocument }}/></>;
}
