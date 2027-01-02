import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { REPORT_BY_KEY, REPORT_TOOLS } from "../../src/lib/agent/report-tools.ts";
import { validateParams } from "../../src/lib/agent/schema.ts";
import { SYSTEM_BY_KEY } from "../../src/lib/agent/system-registry.ts";
import { CONTROL_QUESTIONS } from "./control-questions.ts";

// The control questions (07.12.2026) stay in step with the assistant: every expected source exists, takes the input as
// written, and every question is in the document people work through.
const doc = readFileSync(new URL("../../docs/assistant-control-questions.md", import.meta.url), "utf8");

describe("control questions of the assistant", () => {
  it("name an existing report with valid parameters, or an existing section", () => {
    for (const item of CONTROL_QUESTIONS) {
      if (item.source.tool === "get_report") {
        const report = REPORT_BY_KEY.get(String(item.source.input.report));
        assert.ok(report, `${item.id}: report ${item.source.input.report}`);
        const valid = validateParams(REPORT_TOOLS[0].params, item.source.input);
        assert.ok(valid.ok, `${item.id}: ${JSON.stringify(valid)}`);
        assert.notEqual(report.args(item.source.input), null, `${item.id}: the report gets what it needs (${report.needs})`);
      } else if (item.source.tool === "search_system") {
        assert.ok(SYSTEM_BY_KEY.get(item.source.section), `${item.id}: section ${item.source.section}`);
      }
    }
  });

  it("cover the new sections, the money reports and the refusals, with unique ids", () => {
    const reports = new Set(CONTROL_QUESTIONS.flatMap(item => item.source.tool === "get_report" ? [String(item.source.input.report)] : []));
    for (const key of ["trade_profit", "trade_accruals", "promo_results", "promo_claims", "trade_acts", "receivables", "payables", "cash_calendar",
      "stock_cover", "stock_cover_product", "supplier_order", "lapsed_customers", "abc_revenue", "idle_stock", "order_shortages"]) {
      assert.ok(reports.has(key), key);
    }
    assert.ok(CONTROL_QUESTIONS.filter(item => item.source.tool === "refusal").length >= 3, "questions the assistant must refuse");
    assert.equal(new Set(CONTROL_QUESTIONS.map(item => item.id)).size, CONTROL_QUESTIONS.length);
  });

  it("are all in the document people check the answers by", () => {
    for (const item of CONTROL_QUESTIONS) {
      assert.ok(doc.includes(`| ${item.id} |`), `${item.id} is in docs/assistant-control-questions.md`);
      assert.ok(doc.includes(item.question), `${item.id}: the question is written in the document as in the set`);
    }
  });
});
