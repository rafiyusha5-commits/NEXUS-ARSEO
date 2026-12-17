import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { PublicError } from "@/lib/errors/public-message";
import { shipmentDrive } from "@/lib/google/drive-server";
import { readFirstSheet } from "@/lib/google/order-workbook-sheet";
import { shipmentDriveGateway } from "@/lib/google/shipment-gateway";
import { parseOrderDistribution, type DistributionTruck } from "@/lib/shipments/order-distribution";
import { isDistributionSheet } from "@/lib/shipments/order-workbook-extra";

// «Распределение заказов» of the shipment's Drive folder for «Товары из инвойса»: read with read-only scopes, never
// written. Only a table still inside the bound folder is read (as on the workbook page); at most three candidates.
const SHEET = "application/vnd.google-apps.spreadsheet";
const first = (name: string) => /^распределение заказов/iu.test(name.trim()) ? 0 : 1;

/** The truck blocks of the first table that has them; null — the folder has no such table (or none bound). */
export async function readShipmentDistribution(supabase: SupabaseClient, shipmentId: string, codes: readonly string[]):
  Promise<{ name: string; trucks: DistributionTruck[] } | { error: string } | null> {
  try {
    const db = await shipmentDriveGateway(supabase);
    const [binding, files] = await Promise.all([
      db.from("shipment_drive_folders").select("folder_id").eq("shipment_id", shipmentId).maybeSingle(),
      db.from("shipment_drive_files").select("file_id,name,mime_type").eq("shipment_id", shipmentId).eq("present", true).limit(1000),
    ]);
    if (binding.error || files.error) return { error: "привязка Google Drive сейчас недоступна" };
    const folderId = binding.data?.folder_id as string | undefined;
    if (!folderId) return null;
    const candidates = ((files.data ?? []) as { file_id: string; name: string; mime_type: string }[])
      .filter(file => isDistributionSheet(file.name, file.mime_type))
      .sort((a, b) => first(a.name) - first(b.name) || a.name.localeCompare(b.name, "ru")).slice(0, 3);
    for (const file of candidates) {
      const reference = await shipmentDrive().scopedReference(file.file_id, AbortSignal.timeout(20000));
      if (reference.mimeType !== SHEET || !reference.ancestors?.includes(folderId)) continue;
      const trucks = parseOrderDistribution(await readFirstSheet(file.file_id), codes);
      if (trucks.length) return { name: file.name, trucks };
    }
    return null;
  } catch (error) {
    return { error: error instanceof PublicError ? error.message.replace(/\.$/u, "") : "не удалось прочитать таблицу" };
  }
}
