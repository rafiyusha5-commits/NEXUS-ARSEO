// The server actions of the bank screen in a browser test: `window.decide` (tests/ui/bank.browser.tsx) stands for the
// database and the answer. Reading a statement is the synthetic one of scripts/test-receivables-ui.mjs.
export { importBankOutgoing, readBankStatementPdf } from "../finance/bank-statement-pdf.mock";
declare global { interface Window { decide: (name: string, data: FormData) => Promise<void> } }
const action = (name: string) => (data: FormData) => window.decide(name, data);
export const payExpenseFromBankLine = action("pay"), advanceFromBankLine = action("advance"), linkBankLineToPayment = action("link"),
  ignoreBankLine = action("ignore-out"), resetBankLine = action("reset-out"), resolveBankLineAction = action("resolve");
