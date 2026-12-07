import type { PdfStatementResult } from "../../src/app/finance/bank/actions";
// Synthetic answer of the server reading a PDF statement (scripts/test-receivables-ui.mjs): no real data.
export async function readBankStatementPdf(): Promise<PdfStatementResult> {
  const own = { rowNumber: 1, recipient_account: "KZ00999SYNTTB00000001", identity_source: "statement" as const, doc_number: "00-1001", doc_date: "2026-12-07",
    payer_name: "ТОО «Синтетика»", payer_bin: "990000000099", payer_account: "KZ00999SYNTDB00000001" };
  return {
    ok: true,
    file: { name: "statement.pdf", sha: "b".repeat(64) },
    statement: {
      accounts: ["KZ00999SYNTTB00000001"], periodFrom: "2026-12-07", periodTo: "2026-12-07", currency: "KZT", documents: 3, outgoing: 1, problems: [],
      incoming: [
        { ...own, operation_id: "2026-12-07T09:40|00-1001|in|14210553.08", amount: 14210553.08, purpose: "Выплата вклада по договору <b>синтетика</b>" },
        { rowNumber: 2, recipient_account: "KZ00999SYNTTB00000001", identity_source: "statement", operation_id: "2026-12-07T11:02|77|in|50000.00",
          doc_number: "77", doc_date: "2026-12-07", amount: 50000, payer_name: "ТОО «Покупатель»", payer_bin: "990000000021",
          payer_account: "KZ00999SYNTCU00000001", purpose: "Оплата за товар по счёту SO-2026-000123 без НДС" },
      ],
    },
    summary: {
      bank: "Alatau City Bank", ownerBin: "990000000099", ownerName: "ТОО «Синтетика»", opening: 0, closing: 13985553.08, turnoverDebit: 275000,
      turnoverCredit: 14260553.08,
      outgoing: [{ row: 3, date: "2026-12-07", time: "13:20", postingDate: "2026-12-07", docNumber: "2041", direction: "out", amount: 275000, knp: "819",
        purpose: "Оплата за грузоперевозки Караганда-Алматы согл счета №41 от 07.12.2026г. Прочие платежи по транспортным услугам",
        counterpartyName: "ИП Синтетический перевозчик", counterpartyBin: "880000000035", counterpartyBic: "SYNBKZKX", counterpartyAccount: "KZ00999SYNTCR00000001" }],
    },
  };
}
// Synthetic answer of loading the payments out (202612071100).
export async function importBankOutgoing(): Promise<{ ok: boolean; message: string }> {
  return { ok: true, message: "Списаний загружено: 1. Разнесите их ниже — оплата вносится только после подтверждения." };
}
// The decisions on a payment out are form actions; here they only record what was sent.
const sent = (name: string) => async (data: FormData) => { document.getElementById("sent")!.textContent = `${name}:${String(data.get("line_id"))}:${String(data.get("expense_id") ?? data.get("payment_id") ?? data.get("advance_for") ?? data.get("category"))}`; };
export const payExpenseFromBankLine = sent("pay"), advanceFromBankLine = sent("advance"), linkBankLineToPayment = sent("link"),
  ignoreBankLine = sent("ignore"), resetBankLine = sent("reset");
