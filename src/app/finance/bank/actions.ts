"use server";

import { createHash } from "node:crypto";
import { requireUser } from "@/lib/auth/access";
import { loadPermissions } from "@/lib/permissions";
import { PdfTextError, readPdfText } from "@/lib/document-extraction/pdf-text";
import type { ParsedStatement } from "@/lib/finance/bank-statement";
import { readPdfStatement, toParsedStatement, type StatementOperation } from "@/lib/finance/bank-statement-pdf";

// A bank statement as PDF (202612071000): read on the server in the isolated PDF worker, checked against the bank's own
// totals and handed back to the page for the usual preview and confirmation. The file is not stored and nothing is
// written here.
export type PdfStatementSummary = {
  bank: string; ownerBin: string | null; ownerName: string | null; opening: number; closing: number;
  turnoverDebit: number; turnoverCredit: number; outgoing: StatementOperation[];
};
export type PdfStatementResult =
  | { ok: true; file: { name: string; sha: string }; statement: ParsedStatement; summary: PdfStatementSummary }
  | { ok: false; message: string };

const MAX_STATEMENT_BYTES = 4 * 1024 * 1024;

export async function readBankStatementPdf(data: FormData): Promise<PdfStatementResult> {
  const file = data.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Выберите PDF-выписку." };
  if (!/\.pdf$/i.test(file.name)) return { ok: false, message: "Нужен PDF-файл выписки." };
  if (file.size > MAX_STATEMENT_BYTES) return { ok: false, message: "Файл больше 4 МБ: выгрузите выписку за более короткий период." };
  const { supabase } = await requireUser();
  const permissions = await loadPermissions(supabase, ["receivables.manage"] as const);
  if (!permissions["receivables.manage"]) return { ok: false, message: "Нет права загружать выписки банка." };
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
    const statement = readPdfStatement(pages);
    return {
      ok: true,
      file: { name: file.name.slice(0, 255), sha: createHash("sha256").update(bytes).digest("hex") },
      statement: toParsedStatement(statement),
      summary: {
        bank: statement.bank, ownerBin: statement.ownerBin, ownerName: statement.ownerName, opening: statement.opening,
        closing: statement.closing, turnoverDebit: statement.turnoverDebit, turnoverCredit: statement.turnoverCredit,
        outgoing: statement.operations.filter(operation => operation.direction === "out"),
      },
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Выписка не прочитана." };
  }
}
