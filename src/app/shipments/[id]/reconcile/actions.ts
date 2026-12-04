"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/access";
import { runDocumentCheckAfterRecognition } from "@/lib/document-check/run";
import { KEEP_EACH, agreedDecisions, chosenDecision, describeOutcome, keepEachDecision, manualDecision, type ReconcileDecision, type ReconcileRow } from "@/lib/documents/reconcile";
import { applyReconciliation, type ReconcileOutcome } from "@/lib/documents/reconcile-service";
import { PublicError, publicErrorMessage } from "@/lib/errors/public-message";
import { refreshLogistAfterChange } from "@/lib/logist/run";
import { loadPermissions } from "@/lib/permissions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROW = /^(?:all|[0-9a-f-]{36}):[a-z_]{2,60}$/i;
const value = (formData: FormData, key: string) => { const raw = formData.get(key); return typeof raw === "string" ? raw.trim() : ""; };
const STALE = "Документы поставки изменились. Обновите страницу и проверьте сверку ещё раз.";

/** One decision («row» — a value of a document, «manual» — typed by the employee), all values found in a single document («singles») or every agreed value («agreed»). */
export async function acceptReconciliationAction(formData: FormData) {
  const shipmentId = value(formData, "shipment_id");
  if (!UUID.test(shipmentId)) redirect("/shipments");
  const page = `/shipments/${shipmentId}/reconcile`;
  const mode = value(formData, "mode"), rowId = value(formData, "row_id"), chosen = value(formData, "value");
  if (!["row", "manual", "singles", "agreed"].includes(mode) || (["row", "manual"].includes(mode) && (!ROW.test(rowId) || !chosen || chosen.length > 500)))
    redirect(`${page}?error=${encodeURIComponent(mode === "manual" ? "Введите значение (до 500 символов)" : "Выберите значение")}`);
  const { supabase } = await requireUser();
  const permissions = await loadPermissions(supabase, ["source_documents.review", "shipments.view", "documents.view", "shipments.update"] as const);
  if (!permissions["source_documents.review"] || !permissions["shipments.view"] || !permissions["documents.view"])
    redirect(`${page}?error=${encodeURIComponent("Нет права принимать данные сверки")}`);
  const choose = (rows: ReconcileRow[]): ReconcileDecision[] => {
    if (mode === "agreed") return agreedDecisions(rows);
    if (mode === "singles") return rows.filter(row => row.state === "single").flatMap(row => chosenDecision(row, row.options[0].value) ?? []);
    const row = rows.find(item => item.id === rowId);
    if (!row) throw new PublicError(STALE);
    const decision = mode === "manual" ? manualDecision(row, chosen) : chosen === KEEP_EACH && row.options.length > 1 ? keepEachDecision(row) : chosenDecision(row, chosen);
    if (!decision) throw new PublicError(mode === "manual"
      ? row.type === "number" ? "Введите число, например 20450 или 20 450,5" : row.type === "date" ? "Введите дату в виде ДД.ММ.ГГГГ" : "Введите значение (до 500 символов)"
      : STALE);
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
