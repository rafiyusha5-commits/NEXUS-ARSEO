import { createRoot } from "react-dom/client";
import { ProcessingStatus } from "../../src/components/documents/processing-status";
import type { ProcessingReceipt } from "../../src/lib/documents/processing-status";
const common: Omit<ProcessingReceipt, "id" | "state"> = { kind: "import", stage: "registering", started_at: "2030-01-01T00:00:00Z", updated_at: "2030-01-01T00:00:10Z", lease_until: "2030-01-01T00:02:00Z", finished_at: null, error_code: null };
const completed: ProcessingReceipt = { ...common, id: "synthetic-completed", state: "completed", stage: "finished", finished_at: "2030-01-01T00:00:10Z" };
// ?done shows only saved results: the list then stays folded.
const receipts: ProcessingReceipt[] = new URLSearchParams(location.search).has("done") ? [completed, { ...completed, id: "synthetic-completed-2" }] : [
  { ...common, id: "synthetic-interrupted", state: "running" },
  completed,
  { ...common, id: "synthetic-uncertain", state: "needs_action", error_code: "SAVE_UNCERTAIN" },
  { ...common, id: "synthetic-retry", state: "failed", error_code: "SOURCE_UNAVAILABLE" },
];
createRoot(document.getElementById("root")!).render(<ProcessingStatus serverNow={Date.parse("2030-01-01T00:03:00Z")} receipts={receipts}/>);
