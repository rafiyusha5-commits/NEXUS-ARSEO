import { createRoot } from "react-dom/client";
import { ImportReview } from "../../src/components/finance/import-review";
import { BankStatementImport } from "../../src/components/finance/bank-statement-import";

// ?statement: the loading of a bank statement (a PDF read by a synthetic server action, 202612071000). Decisions on the
// payments are checked on the bank screen itself: scripts/test-bank-ui.mjs.
createRoot(document.getElementById("root")!).render(location.search.includes("statement")
  ? <BankStatementImport currencies={["KZT", "USD"]} canPay/>
  : <ImportReview payload={{kind:"bank",file_name:"synthetic.txt",file_sha256:"a".repeat(64),problems:[],currency:"KZT",rows:[{rowNumber:12,amount:1234.56}]}}/>);
