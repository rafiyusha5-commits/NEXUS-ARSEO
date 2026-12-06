"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/access";
import { publicErrorMessage } from "@/lib/errors/public-message";
import { readChainReport } from "@/lib/promo-claims/chain-report";
import { readWorkbookSheets } from "@/lib/promo-claims/read-workbook";
import { PdfTextError, readPdfText } from "@/lib/document-extraction/pdf-text";
import { lineMeaning, readActR1 } from "@/lib/trade-acts/act-r1";

// Trade spend of customers (202612051000): every check is in the database functions; these only pass the form on.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function text(data: FormData, key: string) { const value = data.get(key); return typeof value === "string" ? value.trim() : ""; }
function uuid(data: FormData, key: string, required = true) {
  const value = text(data, key);
  if (!value && !required) return null;
  return UUID.test(value) ? value : null;
}
function day(data: FormData, key: string) { const value = text(data, key); return DAY.test(value) ? value : null; }
function amount(data: FormData, key: string) {
  const raw = text(data, key).replace(/\s/g, "").replace(",", ".");
  const value = Number(raw);
  return raw && Number.isFinite(value) ? value : null;
}
// Back to the tab the form was on, keeping the period.
function back(data: FormData, message: string, type: "success" | "error" = "success") {
  const tab = text(data, "tab") || "profit";
  const from = day(data, "return_from"), to = day(data, "return_to"), program = uuid(data, "return_program", false);
  return `/trade-spend?tab=${encodeURIComponent(tab)}${from ? `&from=${from}` : ""}${to ? `&to=${to}` : ""}${program ? `&program=${program}` : ""}&${type}=${encodeURIComponent(message)}`;
}

async function run(data: FormData, rpc: string, args: Record<string, unknown>, done: string, failed: string) {
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc(rpc, args);
  if (error) redirect(back(data, publicErrorMessage(error, failed), "error"));
  revalidatePath("/trade-spend");
  redirect(back(data, done));
}

export async function createTradeTerm(data: FormData) {
  await run(data, "create_trade_term", {
    p_customer_id: uuid(data, "customer_id"), p_kind: text(data, "kind"), p_percent: amount(data, "percent"), p_period: text(data, "period"),
    p_valid_from: day(data, "valid_from"), p_valid_to: day(data, "valid_to"),
    p_contract_reference: text(data, "contract_reference") || null, p_note: text(data, "note") || null,
  }, "Условие сохранено черновиком: его утверждает Директор или Исполнительный директор", "Не удалось сохранить условие.");
}
export async function approveTradeTerm(data: FormData) {
  await run(data, "approve_trade_term", { p_term_id: uuid(data, "term_id") }, "Условие утверждено", "Не удалось утвердить условие.");
}
export async function endTradeTerm(data: FormData) {
  await run(data, "end_trade_term", { p_term_id: uuid(data, "term_id"), p_valid_to: day(data, "valid_to") },
    "Условие закрыто датой", "Не удалось закрыть условие.");
}
export async function cancelTradeTerm(data: FormData) {
  await run(data, "cancel_trade_term", { p_term_id: uuid(data, "term_id"), p_reason: text(data, "reason") }, "Условие отменено", "Не удалось отменить условие.");
}

export async function createTradePayment(data: FormData) {
  await run(data, "create_trade_payment", {
    p_customer_id: uuid(data, "customer_id"), p_kind: text(data, "kind"), p_period_start: day(data, "period_start"), p_period_end: day(data, "period_end"),
    p_amount: amount(data, "amount"), p_currency_id: uuid(data, "currency_id"), p_amount_includes_vat: data.get("amount_includes_vat") === "on",
    p_commercial_program_id: uuid(data, "commercial_program_id", false), p_document_number: text(data, "document_number") || null,
    p_document_date: day(data, "document_date"), p_note: text(data, "note") || null,
  }, "Выплата сохранена черновиком: её утверждает Директор или Исполнительный директор", "Не удалось сохранить выплату.");
}
export async function approveTradePayment(data: FormData) {
  await run(data, "approve_trade_payment", { p_payment_id: uuid(data, "payment_id") }, "Выплата утверждена", "Не удалось утвердить выплату.");
}
export async function markTradePaymentPaid(data: FormData) {
  await run(data, "mark_trade_payment_paid", {
    p_payment_id: uuid(data, "payment_id"), p_paid_on: day(data, "paid_on"), p_payment_reference: text(data, "payment_reference") || null,
  }, "Оплата отмечена", "Не удалось отметить оплату.");
}
export async function cancelTradePayment(data: FormData) {
  await run(data, "cancel_trade_payment", { p_payment_id: uuid(data, "payment_id"), p_reason: text(data, "reason") }, "Выплата отменена", "Не удалось отменить выплату.");
}

// A claim can be created with the chain's file: it is read straight into the new draft.
export async function createPromoClaim(data: FormData) {
  const file = reportFile(data);
  const { supabase } = await requireUser();
  const { data: claimId, error } = await supabase.rpc("create_promo_claim", {
    p_program_id: uuid(data, "program_id"), p_customer_id: uuid(data, "customer_id"), p_document_number: text(data, "document_number") || null,
    p_document_date: day(data, "document_date"), p_note: text(data, "note") || null,
  });
  if (error || typeof claimId !== "string") redirect(back(data, publicErrorMessage(error, "Не удалось создать расшифровку."), "error"));
  revalidatePath("/trade-spend");
  if (!file) redirect(back(data, "Расшифровка создана: загрузите файл сети или добавьте строки"));
  const result = await importFile(supabase, claimId, file);
  redirect(back(data, result.ok ? `Расшифровка создана. ${result.message}` : `Расшифровка создана, но файл не прочитан: ${result.message}`, result.ok ? "success" : "error"));
}

// The chain's report file (Excel). Not a file, an empty one or a big one is refused before it is read.
const MAX_REPORT_BYTES = 4 * 1024 * 1024;
function reportFile(data: FormData) {
  const value = data.get("file");
  return value instanceof File && value.size > 0 ? value : null;
}

type Supabase = Awaited<ReturnType<typeof requireUser>>["supabase"];
async function importFile(supabase: Supabase, claimId: string, file: File): Promise<{ ok: boolean; message: string }> {
  if (file.size > MAX_REPORT_BYTES) return { ok: false, message: "файл больше 4 МБ" };
  if (!/\.xlsx$/i.test(file.name)) return { ok: false, message: "нужен файл Excel .xlsx (старый .xls откройте в Excel и сохраните как .xlsx)" };
  const bytes = await file.arrayBuffer();
  let sheets;
  try {
    sheets = await readWorkbookSheets(bytes);
  } catch {
    return { ok: false, message: "файл не открылся как Excel .xlsx" };
  }
  const parsed = readChainReport(sheets);
  if (!parsed.ok) return { ok: false, message: parsed.error };
  const sha256 = createHash("sha256").update(Buffer.from(bytes)).digest("hex");
  const { data: result, error } = await supabase.rpc("import_promo_claim_lines", {
    p_claim_id: claimId, p_file_name: file.name.slice(0, 255), p_file_sha256: sha256, p_sheet_name: parsed.report.sheet,
    p_rows: parsed.report.rows, p_skipped: parsed.report.skipped, p_file_total: parsed.report.fileTotal,
  });
  if (error) return { ok: false, message: publicErrorMessage(error, "не удалось сохранить строки") };
  const saved = Number(result?.lines_saved ?? 0), problems = Number(result?.problems ?? 0);
  if (!saved) return { ok: false, message: `ни одна строка не подошла к товарам промо (${problems} не распознано) — смотрите список под расшифровкой` };
  return { ok: true, message: `Из файла сохранено строк: ${saved}${problems ? `, не распознано: ${problems} — смотрите список под расшифровкой` : ""}. Проверьте строки перед утверждением.` };
}

export async function importPromoClaimFile(data: FormData) {
  const claimId = uuid(data, "claim_id");
  const file = reportFile(data);
  if (!claimId || !file) redirect(back(data, "Выберите файл расшифровки сети", "error"));
  const { supabase } = await requireUser();
  const result = await importFile(supabase, claimId, file);
  revalidatePath("/trade-spend");
  redirect(back(data, result.ok ? result.message : `Файл не прочитан: ${result.message}`, result.ok ? "success" : "error"));
}
export async function setPromoClaimLine(data: FormData) {
  await run(data, "set_promo_claim_line", {
    p_claim_id: uuid(data, "claim_id"), p_product_id: uuid(data, "product_id"), p_quantity_pieces: amount(data, "quantity_pieces"),
    p_claimed_amount: amount(data, "claimed_amount"),
  }, "Строка расшифровки сохранена", "Не удалось сохранить строку.");
}
export async function removePromoClaimLine(data: FormData) {
  await run(data, "remove_promo_claim_line", { p_line_id: uuid(data, "line_id") }, "Строка удалена", "Не удалось удалить строку.");
}
export async function approvePromoClaim(data: FormData) {
  await run(data, "approve_promo_claim", { p_claim_id: uuid(data, "claim_id") },
    "Расшифровка утверждена: акционный бонус ждёт оплаты на вкладке «Выплаты сетям»", "Не удалось утвердить расшифровку.");
}
export async function cancelPromoClaim(data: FormData) {
  await run(data, "cancel_promo_claim", { p_claim_id: uuid(data, "claim_id"), p_reason: text(data, "reason") }, "Расшифровка отменена", "Не удалось отменить расшифровку.");
}

// Chains' acts of completed works (202612061100): the PDFs are read here, recorded for checking, and posted as draft
// payments once the employee has checked every line.
const MAX_ACT_FILES = 10;
const MAX_ACT_BYTES = 4 * 1024 * 1024;

async function readAct(file: File): Promise<{ ok: true; act: ReturnType<typeof actPayload>; sha256: string } | { ok: false; message: string }> {
  if (!/\.pdf$/i.test(file.name)) return { ok: false, message: "нужен PDF" };
  if (file.size > MAX_ACT_BYTES) return { ok: false, message: "файл больше 4 МБ" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  let pages;
  try {
    pages = (await readPdfText(bytes)).pages;
  } catch (error) {
    return { ok: false, message: error instanceof PdfTextError && error.code === "PDF_TIMEOUT" ? "PDF читался слишком долго" : "PDF не открылся" };
  }
  if (!pages.some(page => page?.some(item => item.str.trim()))) return { ok: false, message: "это скан без текста — внесите выплату вручную" };
  const parsed = readActR1(pages);
  if (!parsed.ok) return { ok: false, message: parsed.error };
  return { ok: true, act: actPayload(parsed.act), sha256: createHash("sha256").update(bytes).digest("hex") };
}

function actPayload(act: Extract<ReturnType<typeof readActR1>, { ok: true }>["act"]) {
  return {
    executor_bin: act.executorBin, executor_name: act.executorName, number: act.number, date: act.date, contract: act.contract,
    total: act.total?.toFixed(2) ?? null, vat_total: act.vatTotal?.toFixed(2) ?? null,
    lines: act.lines.map(line => {
      const meaning = lineMeaning(line.description, act.date);
      return { no: line.no, description: line.description, amount: line.amount.toFixed(2), vat: line.vat.toFixed(2),
        kind: meaning.kind, period_start: meaning.periodStart, period_end: meaning.periodEnd, chain: meaning.chain };
    }),
  };
}

export async function readTradeActs(data: FormData) {
  const files = data.getAll("files").filter((value): value is File => value instanceof File && value.size > 0);
  if (!files.length) redirect(back(data, "Выберите PDF-акты сетей", "error"));
  if (files.length > MAX_ACT_FILES) redirect(back(data, `За раз — не больше ${MAX_ACT_FILES} актов`, "error"));
  const { supabase } = await requireUser();
  let read = 0, duplicates = 0;
  const failed: string[] = [];
  for (const file of files) {
    const result = await readAct(file);
    if (!result.ok) { failed.push(`${file.name.slice(0, 80)}: ${result.message}`); continue; }
    const { data: registered, error } = await supabase.rpc("register_trade_act", {
      p_file_name: file.name.slice(0, 255), p_file_sha256: result.sha256, p_act: result.act,
    });
    if (error) { failed.push(`${file.name.slice(0, 80)}: ${publicErrorMessage(error, "не удалось сохранить")}`); continue; }
    if (registered?.duplicate) duplicates += 1; else read += 1;
  }
  revalidatePath("/trade-spend");
  const parts = [read ? `Прочитано актов: ${read} — проверьте строки и создайте выплаты` : "", duplicates ? `уже были загружены: ${duplicates}` : "",
    failed.length ? `не прочитаны: ${failed.join("; ")}` : ""].filter(Boolean);
  redirect(back(data, parts.join(". ").slice(0, 900), failed.length && !read ? "error" : "success"));
}

export async function postTradeAct(data: FormData) {
  const actId = uuid(data, "act_id");
  const lineIds = data.getAll("line_id").map(value => String(value)).filter(value => UUID.test(value));
  const lines = lineIds.map(id => ({
    line_id: id, kind: text(data, `kind_${id}`), customer_id: uuid(data, `customer_${id}`, false),
    period_start: day(data, `start_${id}`), period_end: day(data, `end_${id}`), program_id: uuid(data, `program_${id}`, false),
  }));
  await run(data, "post_trade_act", { p_act_id: actId, p_lines: lines },
    "Черновики выплат созданы: их утверждает Директор или Исполнительный директор", "Не удалось разобрать акт.");
}

export async function dismissTradeAct(data: FormData) {
  await run(data, "dismiss_trade_act", { p_act_id: uuid(data, "act_id"), p_reason: text(data, "reason") }, "Акт отложен", "Не удалось отложить акт.");
}
