import { createRoot } from "react-dom/client";
import { ImportReview } from "../../src/components/finance/import-review";
import { BankStatementImport } from "../../src/components/finance/bank-statement-import";
import { BankOutgoingSection } from "../../src/components/finance/bank-outgoing-section";
import type { OutgoingLine } from "../../src/lib/finance/bank-outgoing";

// Synthetic payments out waiting for a decision (202612071100): a payment already entered by hand, an invoice found by
// its number, one more than the remainder, a recipient missing from the directory.
const base = { bank: "Alatau City Bank", account: "KZ00999SYNTTB00000001", currency: "KZT", date: "2026-12-06", time: "13:20", posting_date: "2026-12-06",
  knp: "819", payee_ambiguous: false, existing: [], candidates: [] };
const outgoing: OutgoingLine[] = [
  { ...base, id: "line-1", doc_number: "2041", amount: "275000.00", recipient_name: "ИП Синтетический перевозчик", recipient_bin: "880000000035",
    purpose: "Оплата за грузоперевозки Караганда-Алматы согл счета №41 <b>без НДС</b>", payee: { id: "payee-1", name: "Синтетический перевозчик" },
    existing: [{ id: "pay-1", paid_on: "2026-12-05", amount: "275000.00", kind: "payment", note: "Оплачено вручную" }],
    candidates: [
      { expense_id: "exp-41", type: "transport", status: "allocated", amount: "275000.00", remaining: "275000.00", incurred_at: "2026-12-04", due_date: null,
        document_number: "41", document_date: "2026-12-04", shipment: "SH-2026-0001", notes: "Перевозка Караганда-Алматы", number_found: true, exact: true, fits: true },
      { expense_id: "exp-40", type: "transport", status: "confirmed", amount: "120000.00", remaining: "120000.00", incurred_at: "2026-12-02", due_date: null,
        document_number: "40", document_date: "2026-12-02", shipment: null, notes: null, number_found: false, exact: false, fits: false },
    ] },
  { ...base, id: "line-2", doc_number: "2046", amount: "18450.00", recipient_name: "ИП ВЫМЫШЛЕННАЯ ФАМИЛИЯ ИМЯ ОТЧЕСТВО С ОЧЕНЬ ДЛИННЫМ НАЗВАНИЕМ",
    recipient_bin: "770000000258", purpose: "Оплата за услуги нотариальные согл АВР №73", payee: null },
];
// ?statement: the loading of a bank statement (a PDF read by a synthetic server action, 202612071000); ?outgoing: the
// payments out waiting for a decision (202612071100).
createRoot(document.getElementById("root")!).render(location.search.includes("outgoing")
  ? <><BankOutgoingSection lines={outgoing} resolved={[{ id: "done-1", posting_date: "2026-12-05", amount: 1000000, recipient_name: "ТОО «Синтетика»",
      doc_number: "2044", status: "ignored", category: "own", note: "Свои счета", linked_existing: false, currency: { code: "KZT" } }]} canPay error={false}/><p id="sent"/></>
  : location.search.includes("statement")
  ? <BankStatementImport currencies={["KZT", "USD"]} canPay/>
  : <ImportReview payload={{kind:"bank",file_name:"synthetic.txt",file_sha256:"a".repeat(64),problems:[],currency:"KZT",rows:[{rowNumber:12,amount:1234.56}]}}/>);
