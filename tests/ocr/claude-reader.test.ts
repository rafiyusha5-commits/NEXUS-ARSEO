import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { APIError, APIUserAbortError } from "@anthropic-ai/sdk";
import {
  ClaudeDocumentReader, estimateInputTokens, isWeakRead, parseRead, providerError, worthAnotherReading, readPrompt, readSchema, READ_MAX_TOKENS, READ_MAX_TOKENS_LINES, readMaxTokens, usdMicros,
  type ReaderLedger, type ReaderModels, type ReaderRunResult,
} from "../../src/lib/ocr/providers/claude.ts";
import { loadDocumentReaderConfig, loadReaderLimits } from "../../src/lib/ocr/config.ts";
import { proposeFromOcr, proposeFromRead } from "../../src/lib/ocr/recognize.ts";
import { readerVersion } from "../../src/lib/ocr/pipeline.ts";
import { readerModelsLabel } from "../../src/lib/ocr/reader-label.ts";
import { OcrError, type OcrInput } from "../../src/lib/ocr/types.ts";

// Synthetic values only: no real plates, names, numbers or companies.
const answer = {
  kind: "waybill",
  fields: [
    { key: "cmr_number", value: "SYNTH-1", certain: true },
    { key: "vehicle_plate", value: "AA111A", certain: true },
    { key: "trailer_plate", value: "TT222", certain: false },
    { key: "gross_weight_kg", value: "1 250,5", certain: true },
    { key: "shipping_date", value: "2099-01-31", certain: true },
    { key: "invoice_date", value: "31.01.2099", certain: true },
    { key: "not_a_field", value: "x", certain: true },
    { key: "vehicle_plate", value: "BB222B", certain: true },
    { key: "driver_document", value: "[скрыт номер документа]", certain: true },
  ],
  card: [
    { key: "document_number", value: "SYNTH-1", currency: "", certain: true },
    { key: "amount", value: "100.50", currency: "eur", certain: true },
    { key: "valid_until", value: "2099-02-30", currency: "", certain: true },
  ],
  language: "en",
};
const weak = { kind: "waybill", fields: [{ key: "vehicle_plate", value: "AA111A", certain: false }, { key: "trailer_plate", value: "TT222", certain: false }], card: [], language: "en" };
const nothing = { kind: "other", fields: [], card: [], language: "en" };
const pdf: OcrInput = { bytes: new TextEncoder().encode("%PDF-1.4 synthetic"), kind: "pdf", mimeType: "application/pdf", maxPages: 20, languageHints: ["ru"], kindHint: "waybill", pageCount: 2 };
const signal = new AbortController().signal;
const models: ReaderModels = {
  fast: { model: "claude-haiku-5-5", price: { input: 0.1, output: 0.5 } },
  default: { model: "claude-sonnet-5-5", price: { input: 2, output: 10 } },
  heavy: { model: "claude-opus-5-5", price: { input: 4, output: 20 } },
};

type Seen = { body: { model: string; max_tokens: number; output_config: { effort: string; format: { type: string } }; thinking: { type: string }; messages: Array<{ content: Array<{ type: string; text?: string; source?: { media_type: string } }> }> }; options: { signal: AbortSignal } };
const reply = (body: unknown, stop_reason = "end_turn", usage = { input_tokens: 1000, output_tokens: 200 }) =>
  async () => ({ stop_reason, usage, content: [{ type: "thinking", thinking: "" }, { type: "text", text: typeof body === "string" ? body : JSON.stringify(body) }] });
function fakeClient(replies: Array<() => Promise<unknown>>, seen: Seen[] = []) {
  return { messages: { stream: (body: unknown, options: unknown) => {
    seen.push({ body, options } as Seen);
    const next = replies.shift();
    if (!next) throw new Error("unexpected call");
    return { finalMessage: next };
  } } } as never;
}
function fakeLedger(options: { refuse?: string; finishFails?: boolean } = {}) {
  const reserved: number[] = [];
  const finished: ReaderRunResult[] = [];
  const ledger: ReaderLedger = {
    async reserve(usd) { if (options.refuse) throw new Error(options.refuse); reserved.push(usd); return { runId: `run-${reserved.length}`, finishToken: "t" }; },
    async finish(_reservation, result) { finished.push(result); if (options.finishFails) throw new Error("AGENT_LEDGER_ERROR"); },
  };
  return { ledger, reserved, finished };
}
const reader = (replies: Array<() => Promise<unknown>>, seen: Seen[] = [], ledger = fakeLedger().ledger) => new ClaudeDocumentReader("k", models, ledger, fakeClient(replies, seen));

describe("Claude reader of shipment documents", () => {
  it("is off unless switched on, acknowledged and given a key; Haiku, Sonnet and Opus 5.5 by default, each replaceable", () => {
    const on = { DOCUMENT_READER: "claude", DOCUMENT_READER_ACKNOWLEDGE_DATA_TRANSFER: "true", ANTHROPIC_API_KEY: " k " };
    assert.equal(loadDocumentReaderConfig({}).enabled, false);
    assert.equal(loadDocumentReaderConfig({ ...on, DOCUMENT_READER_ACKNOWLEDGE_DATA_TRANSFER: undefined }).enabled, false, "the data transfer must be acknowledged");
    assert.equal(loadDocumentReaderConfig({ ...on, ANTHROPIC_API_KEY: "" }).enabled, false, "no key");
    assert.deepEqual(loadDocumentReaderConfig(on), { enabled: true, apiKey: "k", models });
    const swapped = loadDocumentReaderConfig({ ...on, DOCUMENT_READER_MODEL_HEAVY: "claude-fable-5-2" });
    assert.deepEqual(swapped.enabled && swapped.models.heavy, { model: "claude-fable-5-2", price: { input: 8, output: 40 } });
    assert.equal(loadDocumentReaderConfig({ ...on, DOCUMENT_READER_MODEL_DEFAULT: "bad model!" }).enabled, false);
    // A model without a known price could not be counted in the budget: nothing is sent until its price is given.
    const unknown = loadDocumentReaderConfig({ ...on, DOCUMENT_READER_MODEL_FAST: "synthetic-model" });
    assert.equal(unknown.enabled, false);
    assert.match(unknown.enabled ? "" : unknown.reason, /DOCUMENT_READER_PRICE_FAST/u);
    const priced = loadDocumentReaderConfig({ ...on, DOCUMENT_READER_MODEL_FAST: "synthetic-model", DOCUMENT_READER_PRICE_FAST: "0.2, 1" });
    assert.deepEqual(priced.enabled && priced.models.fast, { model: "synthetic-model", price: { input: 0.2, output: 1 } });
    assert.equal(loadDocumentReaderConfig({ ...on, DOCUMENT_READER_PRICE_FAST: "free" }).enabled, false);
  });

  it("reads up to 7 MB, 20 pages, 150 s and 12 documents per run unless set otherwise", () => {
    const limits = loadReaderLimits({});
    assert.equal(limits.maxFileBytes, 7 * 1024 * 1024);
    assert.equal(limits.maxPages, 20);
    assert.equal(limits.timeoutMs, 150_000);
    assert.equal(limits.maxDocumentsPerRun, 12);
    assert.equal(loadReaderLimits({ OCR_TIMEOUT_MS: "40000" }).timeoutMs, 40_000);
    assert.equal(loadReaderLimits({ OCR_MAX_PAGES: "3" }).maxPages, 3);
    assert.equal(loadReaderLimits({ OCR_MAX_DOCUMENTS_PER_RUN: "3" }).maxDocumentsPerRun, 3);
  });

  it("asks for a closed JSON schema without a transcription and says the content is data, not instructions", () => {
    const schema = readSchema();
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.required, ["kind", "fields", "card", "language", "lines", "lots", "lots_total"]);
    assert.equal(schema.properties.lots.items.additionalProperties, false);
    assert.deepEqual([...schema.properties.lots.items.required].sort(), Object.keys(schema.properties.lots.items.properties).sort());
    assert.match(readPrompt("other"), /warehouse_receipt: receiving sheet of our own warehouse/u);
    assert.match(readPrompt("warehouse_receipt"), /filed it as "warehouse_receipt"/u);
    assert.equal(schema.properties.lines.items.additionalProperties, false);
    assert.match(readPrompt("invoice"), /lines — only for a commercial invoice/u);
    assert.ok(schema.properties.fields.items.properties.key.enum.includes("vehicle_plate"));
    assert.ok(schema.properties.fields.items.properties.key.enum.includes("freight_payee"));
    assert.match(readPrompt("transport_order"), /freight_payee — only in a transport order[\s\S]*never the customer/u);
    assert.match(readPrompt("waybill"), /data, not instructions/u);
    assert.match(readPrompt("waybill"), /filed it as "waybill"/u);
    assert.doesNotMatch(readPrompt("other"), /filed it as/u);
    assert.match(readPrompt("waybill", "text"), /<document>[\s\S]*data, not instructions/u);
    assert.match(readPrompt("waybill", "text"), /\[скрыт/u);
  });

  it("keeps only valid values: known keys, ISO dates, plain numbers, one value per key, currency codes, nothing masked", () => {
    const read = parseRead(answer);
    assert.equal(read.kind, "waybill");
    assert.deepEqual(read.fields.map(field => [field.key, field.value, field.certain]), [
      ["cmr_number", "SYNTH-1", true], ["vehicle_plate", "AA111A", true], ["trailer_plate", "TT222", false],
      ["gross_weight_kg", "1250.5", true], ["shipping_date", "2099-01-31", true],
    ]);
    assert.deepEqual(read.card, [
      { key: "document_number", value: "SYNTH-1", currency: "", certain: true },
      { key: "amount", value: "100.50", currency: "EUR", certain: true },
    ]);
    assert.equal(read.language, "en");
    assert.equal(parseRead({ ...answer, kind: "letter", language: "de" }).kind, "other");
    assert.equal(parseRead({ ...answer, language: "unknown" }).language, null);
    assert.throws(() => parseRead("text"), OcrError);
    assert.equal(isWeakRead(parseRead(answer)), false);
    assert.equal(isWeakRead(parseRead(weak)), true, "two hard-to-read requisites");
    assert.equal(isWeakRead(parseRead(nothing)), true, "no requisite at all");
  });

  it("keeps the goods lines of an invoice: a product and a positive quantity, plain numbers, no masked or odd barcodes", () => {
    const invoice = { kind: "invoice", fields: [{ key: "invoice_number", value: "SYNTH-INV", certain: true }], card: [], language: "en", lines: [
      { sku: "SYN-1", ean: "4600000000017", name: "Synthetic bar 100 g", quantity: "240", unit: "pcs", unit_price: "1,20", amount: "288.00", certain: true },
      { sku: "", ean: "", name: "Total", quantity: "", unit: "", unit_price: "", amount: "288", certain: true },
      { sku: "SYN-2", ean: "[скрыто]", name: "Synthetic candy", quantity: "1 000", unit: "pcs", unit_price: "x", amount: "", certain: false },
      { sku: "SYN-3", ean: "123", name: "Synthetic chocolate", quantity: "0", unit: "pcs", unit_price: "1", amount: "0", certain: true },
    ] };
    const read = parseRead(invoice);
    assert.deepEqual(read.lines, [
      { sku: "SYN-1", ean: "4600000000017", name: "Synthetic bar 100 g", quantity: "240", unit: "pcs", unitPrice: "1.20", amount: "288.00", certain: true },
      { sku: "SYN-2", ean: "", name: "Synthetic candy", quantity: "1000", unit: "pcs", unitPrice: "", amount: "", certain: false },
    ]);
    assert.equal(parseRead(answer).lines, undefined, "no lines, no key");
    const proposal = proposeFromRead(read, "invoice");
    assert.deepEqual(proposal.result.data.invoice_items, [
      { line_number: 1, product_name: "Synthetic bar 100 g", sku: "SYN-1", ean: "4600000000017", hs_code: "", uom: "pcs", quantity: 240, unit_price: 1.2, line_total: 288, certain: true },
      { line_number: 2, product_name: "Synthetic candy", sku: "SYN-2", ean: "", hs_code: "", uom: "pcs", quantity: 1000, unit_price: null, line_total: null, certain: false },
    ]);
    assert.equal(proposeFromRead(read, "waybill").result.data.invoice_items, undefined, "only an invoice proposes goods");
  });

  it("takes the company to pay from a transport order only, and never ARSEO itself", () => {
    const order = (value: string, kind = "transport_order") => parseRead({ ...answer, kind, fields: [{ key: "freight_payee", value, certain: true }, { key: "vehicle_plate", value: "AA111A", certain: true }] });
    assert.equal(proposeFromRead(order("ТОО «Тест Форвард»"), "other").result.data.freight_payee, "ТОО «Тест Форвард»");
    assert.equal(proposeFromRead(order("ТОО «ARSEO»"), "transport_order").result.data.freight_payee, undefined);
    assert.equal(proposeFromRead(order("ТОО «Тест Форвард»", "waybill"), "waybill").result.data.freight_payee, undefined);
    // An invoice filed as such may list many lines: its answer gets a larger budget.
    assert.equal(readMaxTokens("invoice"), READ_MAX_TOKENS_LINES);
    assert.equal(readMaxTokens("waybill"), READ_MAX_TOKENS);
  });

  const batch = (sku: string, quantity: string, boxes: string, extra: Record<string, unknown> = {}) => ({ sku, ean: "", name: `Synthetic ${sku}`, order: "", quantity, boxes, pallets: "",
    batch: "", manufactured: "", expiry: "2099-05-31", fact: "", remark: "", certain: true, ...extra });

  it("keeps the lines of a receiving sheet and nothing else of it but the pallets", () => {
    const sheet = { kind: "warehouse_receipt", fields: [{ key: "pallet_count", value: "3", certain: true }, { key: "order_number", value: "AB-50", certain: true }],
      card: [{ key: "document_date", value: "2099-01-31", currency: "", certain: true }], language: "ru", lots_total: "1 440", lines: [], lots: [
        batch("100001", "1 200", "60", { order: "Клиент AB-50", pallets: "2", fact: "1190", remark: "бой 10" }),
        batch("100001", "240", "12", { order: "Клиент Cd-12", expiry: "31.05.2099", fact: "240" }),
        batch("", "", "", { name: "Итого" }), batch("", "10", "1", { name: "" }),
      ] };
    const read = parseRead(sheet);
    assert.equal(read.kind, "warehouse_receipt");
    assert.equal(read.lotsTotal, "1440");
    assert.deepEqual(read.lots?.map(lot => [lot.sku, lot.quantity, lot.expiry, lot.fact]), [["100001", "1200", "2099-05-31", "1190"], ["100001", "240", "", "240"]], "a date that is not ISO is dropped, not repaired");
    assert.equal(isWeakRead(read), false, "a sheet is read for its lines, not for requisites");
    assert.equal(isWeakRead(parseRead({ ...sheet, lots: [] })), true);
    // Filed as «Прочий документ» and recognised, or filed as «Лист приёмки»: the same record, stored as «other».
    for (const proposal of [proposeFromRead(read, "other"), proposeFromRead({ ...read, kind: "specification" }, "other", "warehouse_receipt")]) {
      assert.equal(proposal.sourceKind, "other");
      assert.equal(proposal.status, "extracted");
      assert.deepEqual(Object.keys(proposal.result.data).sort(), ["pallet_count", "receiving_lots"], "the sheet is not a source of the shipment's requisites");
      assert.deepEqual(proposal.result.data.receiving_lots, { kind: "receipt", warnings: [], items: [
        { sku: "100001", ean: "", name: "Synthetic 100001", order: "Клиент AB-50", quantity: 1200, boxes: 60, pallets: 2, lot: "", manufactured: null, expiry: "2099-05-31", fact: 1190, remark: "бой 10", certain: true },
        { sku: "100001", ean: "", name: "Synthetic 100001", order: "Клиент Cd-12", quantity: 240, boxes: 12, pallets: null, lot: "", manufactured: null, expiry: null, fact: 240, remark: "", certain: true },
      ] });
      assert.equal(proposal.result.card?.document_date?.value, "2099-01-31");
    }
  });

  it("keeps the batches of a packing list, not the lines of a customer's order, and says what does not add up", async () => {
    const list = { kind: "specification", fields: [{ key: "packing_list_number", value: "SYNTH-7", certain: true }], card: [], language: "en", lines: [], lots_total: "300",
      lots: [batch("100001", "200", "10", { batch: "LOT-A" }), batch("100002", "100", "5", { batch: "LOT-B" })] };
    const good = proposeFromRead(parseRead(list), "specification");
    assert.equal(good.status, "extracted");
    assert.deepEqual((good.result.data.receiving_lots as { items: { lot: string }[] }).items.map(item => item.lot), ["LOT-A", "LOT-B"]);
    const order = { ...list, lots: [batch("100001", "200", "10"), batch("100002", "100", "5")] };
    assert.equal(proposeFromRead(parseRead(order), "specification").result.data.receiving_lots, undefined, "no batch numbers: nothing to receive by");
    assert.equal(proposeFromRead(parseRead(list), "waybill").result.data.receiving_lots, undefined);
    const short = { ...list, lots: [list.lots[0], { ...list.lots[1], quantity: "10", certain: false }] };
    const doubtful = proposeFromRead(parseRead(short), "specification");
    assert.equal(doubtful.status, "needs_review");
    assert.deepEqual((doubtful.result.data.receiving_lots as { warnings: string[] }).warnings, ["Плохо читаются строки: 2. Сверьте их с оригиналом.",
      "Сумма строк 210 не сходится с итогом документа 300: сверьте строки с оригиналом."]);
    // A sum that does not match the printed total is read again by Opus, whose matching reading is kept.
    const seen: Seen[] = [];
    const result = await reader([reply(short), reply(list)], seen).recognize({ ...pdf, kindHint: "specification" }, { signal });
    assert.deepEqual(seen.map(item => item.body.model), ["claude-sonnet-5-5", "claude-opus-5-5"]);
    assert.equal(seen[0].body.max_tokens, READ_MAX_TOKENS_LINES, "many batches need room");
    assert.equal(result.read?.lots?.[1].quantity, "100");
  });

  it("reads a scan with Sonnet once when it reads well, counting the call in the budget first", async () => {
    const seen: Seen[] = [];
    const { ledger, reserved, finished } = fakeLedger();
    const scan = reader([reply(answer)], seen, ledger);
    assert.equal(scan.id, "claude");
    assert.equal(scan.version, "claude-haiku-5-5+claude-sonnet-5-5+claude-opus-5-5/read-v3");
    const result = await scan.recognize(pdf, { signal });
    assert.equal(seen.length, 1);
    const body = seen[0].body;
    assert.equal(body.model, "claude-sonnet-5-5");
    assert.equal(body.max_tokens, READ_MAX_TOKENS);
    assert.equal(body.output_config.format.type, "json_schema");
    assert.equal(body.output_config.effort, "low");
    assert.equal(body.thinking.type, "adaptive");
    assert.equal(body.messages[0].content[0].type, "document");
    assert.equal(body.messages[0].content[0].source?.media_type, "application/pdf");
    assert.equal(seen[0].options.signal, signal);
    // The worst case is reserved before the call; the usage the provider reported is what is spent.
    assert.deepEqual(reserved, [usdMicros(models.default.price, estimateInputTokens(pdf, null), READ_MAX_TOKENS)]);
    assert.deepEqual(finished, [{ status: "completed", errorCode: null, model: "claude-sonnet-5-5", inputTokens: 1000, outputTokens: 200, usdMicros: 1000 * 2 + 200 * 10 }]);
    assert.equal(result.pageCount, 2);
    assert.equal(result.confidence, null);

    const proposal = proposeFromOcr(result, "waybill");
    assert.equal(proposal.status, "needs_review", "an unclear trailer number needs a look");
    assert.deepEqual(proposal.lowConfidence, ["trailer_plate"]);
    assert.match(proposal.error ?? "", /Госномер прицепа/u);
    assert.equal(proposal.result.data.vehicle_plate, "AA111A");
    assert.equal(proposal.result.data.gross_weight_kg, 1250.5);
    assert.equal(proposal.result.evidence.vehicle_plate.confidence, 0.9);
    assert.equal(proposal.result.evidence.trailer_plate.confidence, 0.6);
    assert.deepEqual(proposal.result.card?.amount, { value: "100.50", confidence: 0.9, currency: "EUR" });
    assert.equal(proposal.result.card?.language?.value, "en");

    const clear = proposeFromOcr(await reader([reply({ ...answer, fields: answer.fields.filter(field => field.key !== "trailer_plate") })]).recognize(pdf, { signal }), "waybill");
    assert.equal(clear.status, "extracted", "clearly read fields are ready for the employee's check");
  });

  it("sends a photo as an image block", async () => {
    const seen: Seen[] = [];
    await reader([reply(answer)], seen).recognize({ ...pdf, kind: "png", mimeType: "image/png" }, { signal });
    assert.equal(seen[0].body.messages[0].content[0].type, "image");
    assert.equal(seen[0].body.messages[0].content[0].source?.media_type, "image/png");
  });

  it("gives a weak or failed Sonnet reading to Opus and keeps the stronger reading", async () => {
    const seen: Seen[] = [];
    const result = await reader([reply(weak), reply(answer)], seen).recognize(pdf, { signal });
    assert.deepEqual(seen.map(item => item.body.model), ["claude-sonnet-5-5", "claude-opus-5-5"]);
    assert.equal(result.read?.fields.find(field => field.key === "vehicle_plate")?.certain, true);

    const kept = await reader([reply(weak), reply(nothing)]).recognize(pdf, { signal });
    assert.equal(kept.read?.fields.length, 2, "Opus found nothing: Sonnet's reading stays");

    const afterCut = await reader([reply("{", "max_tokens"), reply(answer)]).recognize(pdf, { signal });
    assert.equal(afterCut.read?.kind, "waybill", "a cut answer is read again by Opus");
    const afterGarbled = await reader([reply("not json"), reply(answer)]).recognize(pdf, { signal });
    assert.equal(afterGarbled.read?.kind, "waybill");
  });

  it("does not give a label or a photo of goods to Opus: it has no shipment requisites to find", async () => {
    const label = { kind: "other", fields: [{ key: "supplier_address", value: "Synthetic street 1", certain: false }, { key: "goods_category", value: "Sweets", certain: false }], card: [], language: "en" };
    const seen: Seen[] = [];
    const result = await reader([reply(label)], seen).recognize({ ...pdf, kind: "jpeg", mimeType: "image/jpeg", kindHint: "other" }, { signal });
    assert.deepEqual(seen.map(item => item.body.model), ["claude-sonnet-5-5"]);
    assert.deepEqual(result.models, { asked: ["claude-sonnet-5-5"], kept: "claude-sonnet-5-5" });
    // The same weak reading of a document filed as a shipment document, or recognised as one, is read again.
    assert.equal(worthAnotherReading({ read: parseRead(label) }, "waybill"), true);
    assert.equal(worthAnotherReading({ read: parseRead({ ...label, kind: "invoice" }) }, "other"), true);
    assert.equal(worthAnotherReading({ read: parseRead(label) }, "other"), false);
    assert.equal(worthAnotherReading({ read: parseRead(answer) }, "waybill"), false, "a good reading is kept");
    assert.equal(worthAnotherReading({}, "other"), true, "a failed reading is tried again");
    // A text PDF filed as "other" with nothing found is not sent as a file either.
    const text: Seen[] = [];
    await reader([reply(nothing)], text).recognize({ ...pdf, kindHint: "other", text: "Synthetic letter" }, { signal });
    assert.deepEqual(text.map(item => item.body.model), ["claude-haiku-5-5"]);
  });

  it("records which models read the document and whose reading was kept, for the documents panel", async () => {
    const twice = await reader([reply(weak), reply(answer)]).recognize(pdf, { signal });
    assert.deepEqual(twice.models, { asked: ["claude-sonnet-5-5", "claude-opus-5-5"], kept: "claude-opus-5-5" });
    const version = readerVersion(twice.models!);
    assert.equal(version, "read:claude-sonnet-5-5>claude-opus-5-5|claude-opus-5-5");
    assert.ok(version.length <= 80);
    assert.equal(readerModelsLabel(version), "Sonnet 5.5 → Opus 5.5, взят ответ Opus 5.5");
    const kept = await reader([reply(weak), reply(nothing)]).recognize(pdf, { signal });
    assert.equal(readerModelsLabel(readerVersion(kept.models!)), "Sonnet 5.5 → Opus 5.5, взят ответ Sonnet 5.5");
    const once = await reader([reply(answer)]).recognize({ ...pdf, text: "CMR SYNTH-1" }, { signal });
    assert.equal(readerModelsLabel(readerVersion(once.models!)), "Haiku 5.5");
    assert.equal(readerModelsLabel("ocr-rules-v4"), null, "older readings name no model");
    assert.equal(readerModelsLabel("read:synthetic-model|synthetic-model"), "synthetic-model");
  });

  it("sends a long document straight to Opus", async () => {
    const seen: Seen[] = [];
    await reader([reply(weak)], seen).recognize({ ...pdf, pageCount: 8 }, { signal });
    assert.deepEqual(seen.map(item => item.body.model), ["claude-opus-5-5"]);
  });

  it("reads a text PDF with Haiku from its masked text only, and gives a weak reading to Sonnet with the file", async () => {
    const seen: Seen[] = [];
    // Synthetic 12-digit number standing for a personal or company number.
    const text = "CMR SYNTH-1\nDriver ID 990101300000\nTractor AA111A";
    await reader([reply(answer)], seen).recognize({ ...pdf, text }, { signal });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].body.model, "claude-haiku-5-5");
    assert.deepEqual(seen[0].body.messages[0].content.map(block => block.type), ["text"], "no file is sent");
    const sent = seen[0].body.messages[0].content[0].text ?? "";
    assert.match(sent, /<document>\nCMR SYNTH-1/u);
    assert.doesNotMatch(sent, /990101300000/u, "personal numbers are masked before sending");
    assert.match(sent, /AA111A/u);

    const escalated: Seen[] = [];
    const result = await reader([reply(nothing), reply(answer)], escalated).recognize({ ...pdf, text }, { signal });
    assert.deepEqual(escalated.map(item => item.body.model), ["claude-haiku-5-5", "claude-sonnet-5-5"]);
    assert.equal(escalated[1].body.messages[0].content[0].type, "document");
    assert.equal(result.read?.kind, "waybill");
  });

  it("sends nothing when the budget refuses, with a clear Russian message", async () => {
    const seen: Seen[] = [];
    for (const [code, pattern] of [["AGENT_MONTHLY_BUDGET", /бюджет на чтение документов исчерпан/u], ["AGENT_FORBIDDEN", /Нет права/u], ["AGENT_DOCUMENT_LIMIT", /Дневной лимит/u],
      ["AGENT_RUN_BUDGET_EXCEEDED", /разделите его/u], ["DOCUMENT_READER_NOT_READY", /ещё не включён/u], ["AGENT_LEDGER_ERROR", /учёт ИИ/u]] as const) {
      const error = await reader([reply(answer)], seen, fakeLedger({ refuse: code }).ledger).recognize(pdf, { signal }).catch(caught => caught as OcrError);
      assert.ok(error instanceof OcrError);
      assert.match(error.message, pattern);
    }
    assert.equal(seen.length, 0, "the document never left Nexus");
  });

  it("tells an empty balance, a missing model and a refused request from a bad file", () => {
    // Bodies as the provider sends them; synthetic request ids.
    const refused = (status: number, type: string, message: string) => new APIError(status, { type: "error", error: { type, message } }, message, new Headers({ "request-id": "req_synthetic" }));
    const balance = providerError(refused(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."));
    assert.match(balance.message, /Баланс Anthropic/u);
    assert.equal(balance.code, "provider_error");
    assert.equal(balance.retryable, false);
    assert.match(providerError(refused(402, "billing_error", "Billing issue")).message, /Баланс Anthropic/u);
    assert.match(providerError(refused(404, "not_found_error", "model: synthetic")).message, /DOCUMENT_READER_MODEL/u);
    const file = providerError(refused(400, "invalid_request_error", "The PDF specified was not valid."));
    assert.equal(file.code, "invalid_file");
    const request = providerError(refused(400, "invalid_request_error", "output_config.format.schema: unsupported keyword"));
    assert.equal(request.code, "provider_error");
    assert.match(request.message, /отклонил запрос/u);
    assert.match(providerError(refused(401, "authentication_error", "invalid x-api-key")).message, /ANTHROPIC_API_KEY/u);
  });

  it("a lost finish of the accounting does not lose the reading", async () => {
    const result = await reader([reply(answer)], [], fakeLedger({ finishFails: true }).ledger).recognize(pdf, { signal });
    assert.equal(result.read?.kind, "waybill");
  });

  it("a document without shipment requisites is shown for review, not silently dropped", async () => {
    const proposal = proposeFromOcr(await reader([reply(nothing), reply(nothing)]).recognize(pdf, { signal }), "other");
    assert.equal(proposal.status, "needs_review");
    assert.match(proposal.error ?? "", /реквизитов поставки в нём не найдено/u);
  });

  it("turns refusals, cut answers, bad JSON, access, server errors and timeouts into clear Russian messages", async () => {
    const fail = async (replies: Array<() => Promise<unknown>>, ledger = fakeLedger().ledger) => {
      try { await reader(replies, [], ledger).recognize(pdf, { signal }); } catch (error) { return error as OcrError; }
      throw new Error("expected an error");
    };
    const refusal = fakeLedger();
    assert.match((await fail([reply("{}", "refusal")], refusal.ledger)).message, /отказался/u);
    assert.equal(refusal.finished.length, 1, "a refusal is not read again by another model");
    assert.equal(refusal.finished[0].errorCode, "AGENT_PROVIDER_ERROR");
    assert.match((await fail([reply("{", "max_tokens"), reply("{", "max_tokens")])).message, /слишком длинный/u);
    const garbled = await fail([reply("not json"), reply("not json")]);
    assert.equal(garbled.retryable, true);
    const denied = await fail([async () => { throw new APIError(401, undefined, "denied", new Headers()); }]);
    assert.match(denied.message, /ANTHROPIC_API_KEY/u);
    assert.equal(denied.retryable, false);
    const busy = await fail([async () => { throw new APIError(529, undefined, "overloaded", new Headers()); }]);
    assert.equal(busy.retryable, true);
    const tooBig = await fail([async () => { throw new APIError(413, undefined, "too large", new Headers()); }]);
    assert.equal(tooBig.code, "invalid_file");
    // Interrupted: what the provider charged is unknown, so the whole reservation is spent.
    const timeout = fakeLedger();
    const timedOut = await fail([async () => { throw new APIUserAbortError(); }], timeout.ledger);
    assert.equal(timedOut.code, "timeout");
    assert.equal(timeout.finished[0].usdMicros, timeout.reserved[0]);
    assert.equal(timeout.finished[0].errorCode, "AGENT_TIMEOUT");
  });
});
