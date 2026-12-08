import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { candidateReason, outgoingPayload } from "../../src/lib/finance/bank-outgoing.ts";
import type { PdfStatement } from "../../src/lib/finance/bank-statement-pdf.ts";

// Payments out of a bank statement (202612071100): what is sent to the database and how a proposal is explained.
// Synthetic data.
const statement: PdfStatement = {
  bank: "Alatau City Bank", account: "KZ00999SYNTTB00000001", currency: "KZT", ownerBin: "990000000099", ownerName: "ТОО «Синтетика»",
  periodFrom: "2026-12-07", periodTo: "2026-12-07", opening: 0, closing: 0, turnoverDebit: 293450, turnoverCredit: 293450, problems: [],
  operations: [
    { row: 1, date: "2026-12-07", time: "09:40", postingDate: "2026-12-07", docNumber: "00-520002", direction: "in", amount: 293450, knp: "322",
      purpose: "Возврат вклада", counterpartyName: "ТОО «Синтетика»", counterpartyBin: "990000000099", counterpartyBic: "SYNTKZKA", counterpartyAccount: "KZ00999SYNTDB00000001" },
    { row: 2, date: "2026-12-07", time: "13:20", postingDate: "2026-12-08", docNumber: "2041", direction: "out", amount: 275000, knp: "819",
      purpose: "Оплата за грузоперевозки согл счета №41", counterpartyName: "ИП Синтетический перевозчик", counterpartyBin: "880000000035",
      counterpartyBic: "SYNBKZKX", counterpartyAccount: "KZ00999SYNTCR00000001" },
    { row: 3, date: "2026-12-07", time: "16:45", postingDate: "2026-12-07", docNumber: "2058", direction: "out", amount: 18450, knp: "859",
      purpose: null, counterpartyName: null, counterpartyBin: null, counterpartyBic: null, counterpartyAccount: null },
  ],
};

describe("payments out of a bank statement", () => {
  it("sends only the payments out, with the statement's identity and the date they left the account", () => {
    const payload = outgoingPayload(statement, { name: "statement.pdf", sha: "c".repeat(64) });
    assert.deepEqual({ ...payload, operations: payload.operations.length }, {
      bank: "Alatau City Bank", account: "KZ00999SYNTTB00000001", currency: "KZT", owner_bin: "990000000099",
      file_name: "statement.pdf", file_sha256: "c".repeat(64), operations: 2,
    });
    assert.deepEqual(payload.operations[0], {
      operation_id: "2026-12-07T13:20|2041|out|275000.00", date: "2026-12-07", time: "13:20", posting_date: "2026-12-08", doc_number: "2041",
      amount: 275000, knp: "819", purpose: "Оплата за грузоперевозки согл счета №41", recipient_name: "ИП Синтетический перевозчик",
      recipient_bin: "880000000035", recipient_bic: "SYNBKZKX", recipient_account: "KZ00999SYNTCR00000001",
    });
    assert.equal(payload.operations[1].recipient_bin, null);
  });

  it("explains why an expense is proposed", () => {
    assert.equal(candidateReason({ number_found: true, exact: true, fits: true, document_number: "41" }), "номер 41 есть в назначении, сумма равна остатку");
    assert.equal(candidateReason({ number_found: false, exact: false, fits: true, document_number: null }), "тот же получатель");
    assert.equal(candidateReason({ number_found: true, exact: false, fits: false, document_number: "40" }),
      "номер 40 есть в назначении, списание больше остатка — только как аванс");
  });
});
