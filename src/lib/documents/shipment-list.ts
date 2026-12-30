import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadShipmentDocumentCheck } from "@/lib/document-check/load";
import { parseDocumentCheck, type CheckFinding } from "@/lib/document-check/rules";
import { supportedSource, tooLarge } from "@/lib/google/folder-reconciliation";
import { shipmentDriveGateway } from "@/lib/google/shipment-gateway";
import { loadPermissions } from "@/lib/permissions";
import { isOrderWorkbook } from "@/lib/shipments/order-workbook";
import { autofillFieldNames } from "./autofill";
import { otherPlaceKinds } from "./elsewhere";
import { kitJournal, type KitDocument, type KitRequirement } from "./overview";
import { applicableRequirements, todayIso, type DocumentRequirement } from "./rules";
import { pagesText } from "./split-plan";
import { loadDocumentPermissions } from "./supabase-gateway";
import { readingState, shipmentDocumentList, type DocumentTodoList, type ListedDocument } from "./todo-list";

// The documents of a shipment for its «Документы» tab, read with the employee's own session: the same documents,
// required set, readings, check and Drive files as before, as one list (todo-list.ts).

type One<T> = T | T[] | null;
const one = <T,>(value: One<T> | undefined) => (Array.isArray(value) ? value[0] : value ?? undefined);
type LinkedDocument = {
  id: string; document_type_id: string; document_number: string | null; title: string; document_date: string | null; valid_until: string | null;
  status: string; archived_at: string | null; current_version: number;
  versions: { id: string; version_number: number; is_current: boolean; original_filename: string; mime_type: string }[];
  type: One<{ name_ru: string; code: string; category: string }>;
};
type RequirementRow = DocumentRequirement & { type: One<{ name_ru: string }>; stage: One<{ name: Record<string, string>; sequence_order: number }> };

/** Types whose document moves the stages of a vehicle (private.document_stage_target, 202612200100). */
const VEHICLE_STAGE_TYPES = new Set(["cmr", "customs_declaration"]);

export type ShipmentDocument = ListedDocument & {
  typeId: string; file: { id: string; name: string; mimeType: string; version: number } | null;
  /** The file may hold several documents and has not been split yet. */
  splittable: boolean;
};
export type ShipmentDocuments =
  | { state: "denied" | "unavailable" }
  | { state: "ready"; list: DocumentTodoList; documents: Map<string, ShipmentDocument>; findings: CheckFinding[]; checkFailed: boolean;
      /** The reading a link of a notification names, and its document. */
      readings: Record<string, string>;
      vehicles: { id: string; sequenceNo: number }[]; types: Map<string, string>;
      canUpload: boolean; canSeeDrive: boolean; canImport: boolean; canExtract: boolean; canUpdate: boolean; canDelete: boolean; /** For «Удалить» in the list. */ elsewhere: Record<string, string[]>; driveNew: number; workbook: boolean };

export async function loadShipmentDocuments(supabase: SupabaseClient, shipmentId: string): Promise<ShipmentDocuments> {
  // The shipment and its vehicles are read together with the permissions (RLS limits both).
  const [permissions, rights, { data: shipment }, { data: transports }, { data: splitRows }] = await Promise.all([
    loadDocumentPermissions(supabase),
    loadPermissions(supabase, ["shipments.view", "shipments.update", "source_documents.extract", "documents.drive.view", "prices.purchase.view"] as const),
    supabase.from("shipments").select("type,process_template_id,route_id,leading_stage:shipment_stages!shipments_leading_stage_id_fkey(sequence_order)").eq("id", shipmentId).maybeSingle(),
    supabase.from("shipment_transports").select("id,sequence_no,status").eq("shipment_id", shipmentId),
    // Scans split into their documents (202612090200). Before the migration the query fails and nothing is marked.
    supabase.from("document_splits").select("source_version_id,part_document_id,first_page,last_page").eq("shipment_id", shipmentId).limit(1000),
  ]);
  if (!permissions.view) return { state: "denied" };

  const transportIds = (transports ?? []).map(transport => transport.id as string);
  const ofShipment = `and(entity_type.eq.shipment,entity_id.eq.${shipmentId})`;
  const [links, requirements, sources, check, drive] = await Promise.all([
    supabase.from("document_links")
      .select("entity_type,entity_id,document:documents(id,document_type_id,document_number,title,document_date,valid_until,status,archived_at,current_version,type:document_types(name_ru,code,category),versions:document_versions!document_versions_document_id_fkey(id,version_number,is_current,original_filename,mime_type))")
      .is("removed_at", null).eq("document.versions.is_current", true)
      .or(transportIds.length ? `${ofShipment},and(entity_type.eq.shipment_transport,entity_id.in.(${transportIds.join(",")}))` : ofShipment),
    supabase.from("document_requirements")
      .select("id,document_type_id,applies_to,shipment_type,process_template_id,route_id,is_mandatory,is_active,due_description,type:document_types(name_ru),stage:shipment_stages(name,sequence_order)")
      .eq("is_active", true),
    supabase.from("shipment_source_extractions").select("id,document_id,document_version_id,status,source_kind,extracted_data").eq("shipment_id", shipmentId).neq("status", "superseded").order("updated_at", { ascending: false }),
    loadShipmentDocumentCheck(supabase, shipmentId),
    rights["documents.drive.view"] ? driveFiles(supabase, shipmentId) : null,
  ]);
  if (links.error || requirements.error || sources.error) return { state: "unavailable" };

  const found = new Map<string, { document: LinkedDocument; transportIds: string[]; onShipment: boolean }>();
  for (const row of (links.data ?? []) as unknown as { entity_type: string; entity_id: string; document: One<LinkedDocument> }[]) {
    const document = one(row.document);
    if (!document || document.archived_at) continue;
    const entry = found.get(document.id) ?? { document, transportIds: [], onShipment: false };
    if (row.entity_type === "shipment_transport") entry.transportIds.push(row.entity_id); else entry.onShipment = true;
    found.set(document.id, entry);
  }
  // Fields Nexus filled from the document itself (202612130100). Before the migration the column does not exist: no marks.
  // Where else they stand is asked only for those who may delete a document; without an answer the list says nothing.
  const [{ data: autofillRows }, { data: placeRows }] = found.size ? await Promise.all([
    supabase.from("documents").select("id,autofill").in("id", [...found.keys()]),
    permissions.archive ? supabase.from("document_links").select("document_id,entity_type,entity_id").in("document_id", [...found.keys()]).is("removed_at", null).limit(1000) : { data: [] },
  ]) : [{ data: [] }, { data: [] }];
  const autofilled = new Map((autofillRows ?? []).map(row => [row.id as string, autofillFieldNames(row.autofill)]));

  const rules: KitRequirement[] = shipment ? applicableRequirements((requirements.data ?? []) as unknown as RequirementRow[], {
    type: shipment.type as string, process_template_id: shipment.process_template_id as string | null, route_id: shipment.route_id as string | null,
  }, { withVehicles: true }).map(rule => {
    const stage = one(rule.stage);
    return { typeId: rule.document_type_id, typeName: one(rule.type)?.name_ru ?? "Документ", mandatory: rule.is_mandatory,
      stageName: stage?.name?.ru ?? null, stageOrder: stage?.sequence_order ?? null, perVehicle: rule.applies_to === "shipment_transport" };
  }) : [];
  const vehicles = (transports ?? []).filter(transport => transport.status !== "cancelled")
    .map(transport => ({ id: transport.id as string, sequenceNo: transport.sequence_no as number })).sort((a, b) => a.sequenceNo - b.sequenceNo);
  const kit = kitJournal(rules, [...found.values()].map(({ document, transportIds: own, onShipment }): KitDocument => ({ id: document.id,
    typeId: document.document_type_id, status: document.status, transportIds: own, onShipment })), vehicles,
    one(shipment?.leading_stage as unknown as One<{ sequence_order: number }>)?.sequence_order ?? 1);

  const splitVersions = new Set((splitRows ?? []).map(row => row.source_version_id as string));
  const partPages = new Map((splitRows ?? []).map(row => [row.part_document_id as string, pagesText({ first: row.first_page as number, last: row.last_page as number })]));
  const documents = new Map<string, ShipmentDocument>();
  for (const { document, transportIds: own, onShipment } of found.values()) {
    const type = one(document.type);
    const version = document.versions.find(item => item.is_current && item.version_number === document.current_version);
    const readings = (sources.data ?? []).filter(row => row.document_id === document.id);
    const reading = readings.find(row => row.document_version_id === version?.id) ?? readings[0];
    const data = reading?.extracted_data as { packing_evidence?: unknown; supplier_lots?: { kind?: string }; receiving_lots?: { kind?: string } } | null | undefined;
    const packingList = reading?.source_kind === "specification" && Boolean(data?.packing_evidence || data?.supplier_lots?.kind === "packing" || data?.receiving_lots?.kind === "packing");
    const path = drive?.folderOf.get(document.id);
    documents.set(document.id, {
      id: document.id, typeId: document.document_type_id, typeName: packingList ? "Упаковочный лист" : type?.name_ru ?? "Документ", category: type?.category ?? "other",
      title: document.title, number: document.document_number, date: document.document_date, validUntil: document.valid_until,
      vehicles: vehicles.filter(vehicle => own.includes(vehicle.id)).map(vehicle => vehicle.sequenceNo), rejected: document.status === "rejected",
      reading: readingState(reading && { status: reading.status as string, kind: reading.source_kind as string, current: reading.document_version_id === version?.id }, type?.code, version?.mime_type),
      // The language alone is not worth a check: Nexus fills it in nearly every document (audit 16.12.2026, Л5).
      autofilled: (autofilled.get(document.id) ?? []).filter(name => name !== "язык"),
      notes: [
        version ? `Файл: ${version.original_filename}${version.version_number > 1 ? ` (версия ${version.version_number})` : ""}` : "Файла нет",
        path ? `Папка Drive: ${path}` : "",
        version && splitVersions.has(version.id) ? "Разделён на отдельные документы" : "",
        partPages.has(document.id) ? `Часть общего скана, ${partPages.get(document.id)}` : "",
        // Stages move by documents, and the kit asks for some documents per vehicle: both need the vehicle named.
        onShipment && !own.length && vehicles.length > 1 && (VEHICLE_STAGE_TYPES.has(type?.code ?? "") || rules.some(rule => rule.perVehicle && rule.typeId === document.document_type_id))
          ? "Относится ко всей поставке. Укажите машину в карточке документа, чтобы он вошёл в комплект машины и сдвинул её этап" : "",
      ].filter(Boolean),
      file: version ? { id: version.id, name: version.original_filename, mimeType: version.mime_type, version: version.version_number } : null,
      splittable: version?.mime_type === "application/pdf" && !splitVersions.has(version.id) && !partPages.has(document.id),
    });
  }

  const findings = check.error ? [] : parseDocumentCheck(check.data).findings;
  // The rights the Drive panel asks for (shipment-drive-folder-panel.tsx); loading files also needs documents.create.
  const canSeeDrive = Boolean(rights["documents.drive.view"] && rights["shipments.view"] && rights["shipments.update"] && rights["prices.purchase.view"]);
  const canImport = canSeeDrive && permissions.create;
  return {
    state: "ready", documents, findings, checkFailed: Boolean(check.error), vehicles, canSeeDrive, canImport, canUpload: permissions.create, canUpdate: permissions.update, canDelete: permissions.archive,
    elsewhere: Object.fromEntries([...documents.keys()].map(id => [id, otherPlaceKinds((placeRows ?? []).filter(row => row.document_id === id), shipmentId, transportIds)])),
    canExtract: rights["source_documents.extract"], driveNew: drive?.uploadable ?? 0, workbook: drive?.workbook ?? false,
    readings: Object.fromEntries((sources.data ?? []).map(row => [row.id as string, row.document_id as string])),
    types: new Map(rules.map(rule => [rule.typeId, rule.typeName])),
    list: shipmentDocumentList({ shipmentId, kit, documents: [...documents.values()], findings, driveNew: drive?.uploadable ?? 0, today: todayIso(), canUpload: permissions.create, canImport }),
  };
}

/** The bound Drive folder as it was last checked; null when Drive is not connected — the Drive panel says why. */
async function driveFiles(supabase: SupabaseClient, shipmentId: string) {
  try {
    const db = await shipmentDriveGateway(supabase);
    const { data, error } = await db.from("shipment_drive_files").select("name,path,mime_type,size,present,imported_document_id").eq("shipment_id", shipmentId).limit(2000);
    if (error) return null;
    const rows = data ?? [], present = rows.filter(file => file.present);
    return {
      folderOf: new Map(rows.filter(file => file.imported_document_id).map(file => [file.imported_document_id as string, String(file.path)])),
      workbook: present.some(file => isOrderWorkbook(file.name, file.mime_type)),
      // Google tables are read where they are used; neither they nor files of another format or size are files to upload.
      uploadable: present.filter(file => !file.imported_document_id && !file.mime_type.startsWith("application/vnd.google-apps")
        && supportedSource({ ...file, file_id: "", path: "", revision: "", imported_document_id: null, imported_revision: null }) && !tooLarge(file)).length,
    };
  } catch { return null; }
}
