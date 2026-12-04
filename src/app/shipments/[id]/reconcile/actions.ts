"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/access";
import { runDocumentCheckAfterRecognition } from "@/lib/document-check/run";
import { agreedDecisions, chosenDecision, describeOutcome, type ReconcileDecision, type ReconcileRow } from "@/lib/documents/reconcile";
import { applyReconciliation, type ReconcileOutcome } from "@/lib/documents/reconcile-service";
import { PublicError, publicErrorMessage } from "@/lib/errors/public-message";
import { refreshLogistAfterChange } from "@/lib/logist/run";
import { loadPermissions } from "@/lib/permissions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROW = /^(?:all|[0-9a-f-]{36}):[a-z_]{2,60}$/i;
const value = (formData: FormData, key: string) => { const raw = formData.get(key); return typeof raw === "string" ? raw.trim() : ""; };
const STALE = "Документы поставки изменились. Обновите страницу и проверьте сверку ещё раз.";

/** One decision («row»), all values found in a single document («singles») or every agreed value («agreed»). */
export async function acceptReconciliationAction(formData: FormData) {
  const shipmentId = value(formData, "shipment_id");
  if (!UUID.test(shipmentId)) redirect("/shipments");
  const page = `/shipments/${shipmentId}/reconcile`;
  const mode = value(formData, "mode"), rowId = value(formData, "row_id"), chosen = value(formData, "value");
  if (!["row", "singles", "agreed"].includes(mode) || (mode === "row" && (!ROW.test(rowId) || !chosen || chosen.length > 500)))
    redirect(`${page}?error=${encodeURIComponent("Выберите значение")}`);
  const { supabase } = await requireUser();
  const permissions = await loadPermissions(supabase, ["source_documents.review", "shipments.view", "documents.view", "shipments.update"] as const);
  if (!permissions["source_documents.review"] || !permissions["shipments.view"] || !permissions["documents.view"])
    redirect(`${page}?error=${encodeURIComponent("Нет права принимать данные сверки")}`);
  const choose = (rows: ReconcileRow[]): ReconcileDecision[] => {
    if (mode === "agreed") return agreedDecisions(rows);
    if (mode === "singles") return rows.filter(row => row.state === "single").flatMap(row => chosenDecision(row, row.options[0].value) ?? []);
    const row = rows.find(item => item.id === rowId);
    const decision = row && chosenDecision(row, chosen);
    if (!decision) throw new PublicError(STALE);
    return [decision];
  };
  let outcome: ReconcileOutcome;
  try { outcome = await applyReconciliation(supabase, shipmentId, choose, permissions["shipments.update"]); }
  catch (error) { redirect(`${page}?error=${encodeURIComponent(publicErrorMessage(error, "Не удалось сохранить решение сверки."))}`); }
  if (outcome.confirmed) {
    await runDocumentCheckAfterRecognition(supabase, shipmentId);
    await refreshLogistAfterChange(supabase, shipmentId);
  }
  revalidatePath(page); revalidatePath(`/shipments/${shipmentId}`); revalidatePath(`/assistant/shipments/${shipmentId}`);
  redirect(`${page}?${outcome.errors.length ? "error" : "success"}=${encodeURIComponent(describeOutcome(outcome))}`);
}
