// Payments out of a bank statement into payables (202612071100, docs/bank-outgoing.md): the database finds the recipient,
// proposes expenses and records the confirmed payments; this file names things and builds what is sent to it.
import { operationIdentity, type PdfStatement } from "./bank-statement-pdf.ts";

export type OutgoingCandidate = {
  expense_id: string; type: string; status: string; amount: string; remaining: string; incurred_at: string | null; due_date: string | null;
  document_number: string | null; document_date: string | null; shipment: string | null; notes: string | null;
  number_found: boolean; exact: boolean; fits: boolean;
};
export type OutgoingExisting = { id: string; paid_on: string; amount: string; kind: "payment" | "advance"; note: string | null };
export type OutgoingLine = {
  id: string; bank: string; account: string; currency: string; date: string; time: string | null; posting_date: string; doc_number: string;
  amount: string; knp: string | null; purpose: string | null; recipient_name: string | null; recipient_bin: string | null;
  payee: { id: string; name: string } | null; payee_ambiguous: boolean; existing: OutgoingExisting[]; candidates: OutgoingCandidate[];
};

export const OUTGOING_CATEGORIES: Record<string, string> = {
  own: "Свои счета (перевод, вклад)", tax: "Налоги и платежи в бюджет", salary: "Зарплата и выплаты сотрудникам",
  bank_fee: "Комиссия банка", loan: "Кредит или заём", other: "Другое (укажите что)",
};
export const OUTGOING_STATUS: Record<string, string> = { unmatched: "Не разнесено", paid: "Оплата внесена", ignored: "Не расход Nexus" };

/** Why an expense is proposed for a line, in words. */
export function candidateReason(candidate: Pick<OutgoingCandidate, "number_found" | "exact" | "fits" | "document_number">) {
  const reasons: string[] = [];
  if (candidate.number_found) reasons.push(`номер ${candidate.document_number} есть в назначении`);
  if (candidate.exact) reasons.push("сумма равна остатку");
  else if (!candidate.fits) reasons.push("списание больше остатка — только как аванс");
  return reasons.join(", ") || "тот же получатель";
}

/** The payments out of a statement, as import_bank_outgoing takes them. */
export function outgoingPayload(statement: PdfStatement, file: { name: string; sha: string }) {
  return {
    bank: statement.bank, account: statement.account, currency: statement.currency, owner_bin: statement.ownerBin,
    file_name: file.name, file_sha256: file.sha,
    operations: statement.operations.filter(operation => operation.direction === "out").map(operation => ({
      operation_id: operationIdentity(operation), date: operation.date, time: operation.time, posting_date: operation.postingDate,
      doc_number: operation.docNumber, amount: operation.amount, knp: operation.knp, purpose: operation.purpose,
      recipient_name: operation.counterpartyName, recipient_bin: operation.counterpartyBin, recipient_bic: operation.counterpartyBic,
      recipient_account: operation.counterpartyAccount,
    })),
  };
}
