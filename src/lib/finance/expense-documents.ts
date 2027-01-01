// Expenses proposed from the documents of a shipment (owner request 20.12.2026, variant 2): every expense document of
// the shipment is proposed with the amount, currency, date and payee of its card, until an expense is made from it or an
// employee marks it «Не расход». Pure functions, display only; the database refuses a second live expense of the same type
// from a document (create_confirmed_expense, 202612210100).

/** The expense types a document type proposes, in order. A transport order is an actual expense (owner 20.12.2026). */
export const EXPENSE_TYPES_BY_DOCUMENT: Readonly<Record<string, readonly string[]>> = {
  transport_order: ["transport"],
  payment_invoice: ["other"],
  act: ["other"],
  customs_declaration: ["customs_duty", "tax"],
};
/** The total on a declaration's card is not its duty or VAT: those amounts are entered by the employee. */
const NO_CARD_AMOUNT = new Set(["customs_declaration"]);

export type ExpenseDocument = {
  id: string; typeCode: string; typeName: string; number: string | null; title: string; date: string | null;
  amount: number | null; currencyId: string | null; counterpartyId: string | null; status: string;
};
export type ExistingExpense = { documentId: string | null; expenseType: string; status: string };
export type ExpenseSkip = { documentId: string; expenseType: string };
export type ExpenseProposal = { key: string; document: ExpenseDocument; expenseType: string;
  /** The card's amount, for the first type of a document only. */
  amount: number | null };

const LIVE = (status: string) => status !== "cancelled" && status !== "reversed";

/** Is the expense of a document already made? The one type proposed for a bill, an act or a transport order is a guess the
 *  employee may change («Прочее» → «Перевозка»), so a live expense of any type closes it: proposed again, the same sum
 *  would be entered twice. A declaration carries two sums, each closed by its own expense. */
function entered(document: ExpenseDocument, types: readonly string[], expenseType: string, expenses: readonly ExistingExpense[]): boolean {
  return expenses.some(expense => expense.documentId === document.id && LIVE(expense.status) && (types.length === 1 || expense.expenseType === expenseType));
}

export function expenseProposals(documents: readonly ExpenseDocument[], expenses: readonly ExistingExpense[], skips: readonly ExpenseSkip[]): ExpenseProposal[] {
  const proposals: ExpenseProposal[] = [];
  for (const document of documents) {
    if (document.status === "rejected") continue;
    const types = EXPENSE_TYPES_BY_DOCUMENT[document.typeCode] ?? [];
    types.forEach((expenseType, index) => {
      if (entered(document, types, expenseType, expenses)) return;
      if (skips.some(skip => skip.documentId === document.id && skip.expenseType === expenseType)) return;
      proposals.push({ key: `${document.id}|${expenseType}`, document, expenseType, amount: index === 0 && !NO_CARD_AMOUNT.has(document.typeCode) ? document.amount : null });
    });
  }
  return proposals.sort((a, b) => (a.document.date ?? "").localeCompare(b.document.date ?? "") || a.key.localeCompare(b.key));
}

/** How a document is named in a list: «Договор-заявка на перевозку № 140 от 05.12.2026». */
export function expenseDocumentLabel(document: Pick<ExpenseDocument, "typeName" | "number" | "title" | "date">): string {
  const date = document.date ? ` от ${document.date.slice(8, 10)}.${document.date.slice(5, 7)}.${document.date.slice(0, 4)}` : "";
  return document.number ? `${document.typeName} № ${document.number}${date}` : `${document.typeName}${date} · ${document.title}`;
}
