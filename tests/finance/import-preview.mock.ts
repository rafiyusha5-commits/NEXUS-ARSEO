import type { ImportPayload, ImportReview } from "../../src/lib/finance/import-review";
export async function previewImport(p: ImportPayload) {
  // A PDF statement (identity from the statement, 202612071000): every row new, payments from the owner are own.
  if (p.rows.every(row => row.identity_source === "statement")) {
    const rows = p.rows.map((row, index) => ({ ordinal: index + 1, status: "new" as const, problem: null, amount: Number(row.amount), currency: "KZT",
      customer_name: row.payer_bin === p.owner_bin ? null : "Синтетический покупатель", match_reason: row.payer_bin === p.owner_bin ? "own" : "auto_bin",
      previous_balance: null, legacy_candidates: [] }));
    const review: ImportReview = { fingerprint: "statement", can_confirm: true, existing_batch_id: null,
      totals: [{ currency: "KZT", count: rows.length, amount: rows.reduce((sum, row) => sum + row.amount, 0) }], rows };
    return { review };
  }
  const row=p.rows[0], ok=Boolean(row.operation_id && row.reason);
  const review: ImportReview={ fingerprint:JSON.stringify(row),can_confirm:ok,existing_batch_id:null,
    totals:[{currency:"KZT",count:1,amount:1234.56}],
    rows:[{ordinal:1,status:ok?"new":"error",problem:ok?null:"Нужен устойчивый идентификатор операции из банка",amount:1234.56,currency:"KZT",
      customer_name:'Синтетический <img src=x onerror=alert(1)>',match_reason:"auto_bin",previous_balance:null,legacy_candidates:[]}] };
  return {review};
}
export async function confirmImport() { return {message:"Синтетический пакет подтверждён один раз"}; }
