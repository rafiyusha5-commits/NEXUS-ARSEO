"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/access";
import { loadPermissions } from "@/lib/permissions";
import { PdfTextError, readPdfText } from "@/lib/document-extraction/pdf-text";
import { ruleViolationMessage } from "@/lib/errors/public-message";
import type { ParsedStatement } from "@/lib/finance/bank-statement";
import { bankAnswer } from "@/lib/finance/bank-list";
import { outgoingPayload } from "@/lib/finance/bank-outgoing";
import { readPdfStatement, toParsedStatement, type PdfStatement, type StatementOperation } from "@/lib/finance/bank-statement-pdf";

// A bank statement as PDF (202612071000): read on the server in the isolated PDF worker, checked against the bank's own
// totals and handed back to the page for the usual preview and confirmation. The file is not stored.
export type PdfStatementSummary = {
  bank: string; ownerBin: string | null; ownerName: string | null; opening: number; closing: number;
  turnoverDebit: number; turnoverCredit: number; outgoing: StatementOperation[];
};
export type PdfStatementResult =
  | { ok: true; file: { name: string; sha: string }; statement: ParsedStatement; summary: PdfStatementSummary }
  | { ok: false; message: string };

const MAX_STATEMENT_BYTES = 4 * 1024 * 1024;

async function readStatement(data: FormData): Promise<{ ok: true; statement: PdfStatement; file: { name: string; sha: string } } | { ok: false; message: string }> {
  const file = data.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Выберите PDF-выписку." };
  if (!/\.pdf$/i.test(file.name)) return { ok: false, message: "Нужен PDF-файл выписки." };
  if (file.size > MAX_STATEMENT_BYTES) return { ok: false, message: "Файл больше 4 МБ: выгрузите выписку за более короткий период." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  let pages;
  try {
    pages = (await readPdfText(bytes)).pages;
  } catch (error) {
    return { ok: false, message: error instanceof PdfTextError && error.code === "PDF_TIMEOUT" ? "PDF читался слишком долго." : "PDF не открылся." };
  }
  if (!pages.some(page => page?.some(item => item.str.trim()))) {
    return { ok: false, message: "Это скан без текста: скачайте выписку из интернет-банка заново, в виде PDF с текстом." };
  }
  try {
    return { ok: true, statement: readPdfStatement(pages), file: { name: file.name.slice(0, 255), sha: createHash("sha256").update(bytes).digest("hex") } };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Выписка не прочитана." };
  }
}

export async function readBankStatementPdf(data: FormData): Promise<PdfStatementResult> {
  const { supabase } = await requireUser();
  const permissions = await loadPermissions(supabase, ["receivables.manage", "finance.pay"] as const);
  if (!permissions["receivables.manage"] && !permissions["finance.pay"]) return { ok: false, message: "Нет права загружать выписки банка." };
  const read = await readStatement(data);
  if (!read.ok) return read;
  const { statement, file } = read;
  return {
    ok: true, file, statement: toParsedStatement(statement),
    summary: {
      bank: statement.bank, ownerBin: statement.ownerBin, ownerName: statement.ownerName, opening: statement.opening,
      closing: statement.closing, turnoverDebit: statement.turnoverDebit, turnoverCredit: statement.turnoverCredit,
      outgoing: statement.operations.filter(operation => operation.direction === "out"),
    },
  };
}

// Payments out (202612071100): the file is read again here, so what is loaded is exactly what the bank's PDF says.
// Loading pays nothing; each payment is confirmed later on the page.
export async function importBankOutgoing(data: FormData): Promise<{ ok: boolean; message: string }> {
  const { supabase } = await requireUser();
  const permissions = await loadPermissions(supabase, ["finance.pay"] as const);
  if (!permissions["finance.pay"]) return { ok: false, message: "Загружать списания может сотрудник с правом оплаты." };
  const read = await readStatement(data);
  if (!read.ok) return read;
  if (read.statement.problems.length) return { ok: false, message: "Выписка не сходится с итогами банка — списания не загружаются." };
  const payload = outgoingPayload(read.statement, read.file);
  if (!payload.operations.length) return { ok: false, message: "Списаний в выписке нет." };
  const { data: result, error } = await supabase.rpc("import_bank_outgoing", { p_payload: payload });
  if (error) return { ok: false, message: ruleViolationMessage(error, "Не удалось загрузить списания.") };
  const counts = (result ?? {}) as { new?: number; duplicates?: number; own?: number };
  revalidatePath("/finance/bank");
  return { ok: true, message: `Списаний загружено: ${counts.new ?? 0}` + (counts.own ? `, из них на свои счета: ${counts.own}` : "") +
    (counts.duplicates ? `, уже были в прошлых выписках: ${counts.duplicates}` : "") + ". Разберите их в списке — оплата вносится только после подтверждения." };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const field = (data: FormData, key: string) => { const value = data.get(key); return typeof value === "string" ? value.trim() : ""; };
// The answer opens the next payment of the list; a refusal leaves the same one open (docs/bank-screen.md).
const back = (data: FormData, kind: "success" | "error", message: string, stay = false): never => redirect(bankAnswer(data, kind, message, stay));

async function decide(data: FormData, rpc: string, args: Record<string, unknown>, done: string, failed: string, stay = false) {
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc(rpc, args);
  if (error) back(data, "error", ruleViolationMessage(error, failed));
  revalidatePath("/finance/bank");
  revalidatePath("/finance/payables");
  back(data, "success", done, stay);
}
function line(data: FormData) {
  const id = field(data, "line_id");
  if (!UUID.test(id)) back(data, "error", "Некорректное списание");
  return id;
}

export async function payExpenseFromBankLine(data: FormData) {
  const expense = field(data, "expense_id");
  if (!UUID.test(expense)) back(data, "error", "Выберите расход");
  await decide(data, "pay_expense_from_bank_line", { p_line_id: line(data), p_expense_id: expense }, "Оплата расхода внесена по списанию", "Не удалось внести оплату.");
}
export async function advanceFromBankLine(data: FormData) {
  const kind = field(data, "advance_for");
  if (kind !== "goods" && kind !== "services") back(data, "error", "Укажите, за что аванс: товар или услуги");
  await decide(data, "advance_from_bank_line", { p_line_id: line(data), p_advance_for: kind },
    "Аванс получателю внесён: зачтите его на расходы в «Кредиторке»", "Не удалось внести аванс.");
}
export async function linkBankLineToPayment(data: FormData) {
  const payment = field(data, "payment_id");
  if (!UUID.test(payment)) back(data, "error", "Выберите оплату");
  await decide(data, "link_bank_line_to_payment", { p_line_id: line(data), p_payment_id: payment }, "Списание связано с уже внесённой оплатой", "Не удалось связать.");
}
export async function ignoreBankLine(data: FormData) {
  await decide(data, "ignore_bank_outgoing_line", { p_line_id: line(data), p_category: field(data, "category"), p_note: field(data, "note") || null },
    "Списание отмечено: не расход Nexus", "Не удалось отметить.");
}
export async function resetBankLine(data: FormData) {
  await decide(data, "reset_bank_outgoing_line", { p_line_id: line(data) }, "Отметка снята: списание снова ждёт решения", "Не удалось снять отметку.", true);
}
