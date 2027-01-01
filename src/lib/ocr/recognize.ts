// Turns an OCR text into a *proposal*: the same field rules as for text documents, but with a
// per-field confidence that combines the rule confidence and the OCR confidence of the words the
// value was read from. Nothing here writes anywhere; the proposal always goes to employee review.

import { cleanFieldValue, detectShipmentSourceKind, extractShipmentFields, extractionNeedsReview, recognizedFieldCount, SOURCE_FIELD_DEFINITIONS, type ExtractionResult } from "../document-extraction/rules.ts";
import type { CardFields } from "../document-extraction/card-fields.ts";
import { receivingLots, WAREHOUSE_RECEIPT, type ReceivingLots } from "../document-extraction/receiving-lots.ts";
import type { OcrResult, OcrWord, ReadDocument, ReadLine, ReadLot } from "./types.ts";

/** Fields below this confidence are flagged for a closer look; the whole document needs review if any is. */
export const LOW_CONFIDENCE = 0.8;

const normalize = (value: string) => value.toLocaleLowerCase("ru-RU").replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, "");
const round = (value: number) => Math.round(value * 100) / 100;

/** Mean OCR confidence of the words that make up `value`; null when none of them can be found. */
export function valueConfidence(value: string, words: OcrWord[]) {
  const tokens = value.split(/\s+/).map(normalize).filter(Boolean);
  if (!tokens.length || !words.length) return null;
  const pool = new Map<string, number[]>();
  for (const word of words) {
    const key = normalize(word.text);
    if (key) pool.set(key, [...(pool.get(key) ?? []), word.confidence]);
  }
  const found: number[] = [];
  for (const token of tokens) {
    const list = pool.get(token);
    if (list?.length) found.push(list.reduce((sum, item) => sum + item, 0) / list.length);
  }
  return found.length ? found.reduce((sum, item) => sum + item, 0) / found.length : null;
}

export type OcrProposal = {
  sourceKind: string;
  result: ExtractionResult;
  status: "extracted" | "needs_review" | "failed";
  /** Fields whose confidence is below LOW_CONFIDENCE. */
  lowConfidence: string[];
  confidence: number | null;
  error: string | null;
};

/** Confidence of a field read by Claude: it reports whether the value was clearly legible, not a measured score. */
export const READ_CERTAIN = 0.9;
export const READ_UNCERTAIN = 0.6;

const plainNumber = (value: string) => value ? Number(value) : null;
/** Goods lines read by Claude as invoice_items: numbered in order, numbers as numbers, nothing invented. */
export function invoiceItemsFromRead(lines: readonly ReadLine[]) {
  return lines.map((line, index) => ({
    line_number: index + 1, product_name: line.name, sku: line.sku, ean: line.ean, hs_code: "", uom: line.unit,
    quantity: Number(line.quantity), unit_price: plainNumber(line.unitPrice), line_total: plainNumber(line.amount), certain: line.certain,
  }));
}

/** Batch lines read by Claude; of a packing list only those that name a batch (an order of a customer names none). */
export function receivingLotsFromRead(kind: ReceivingLots["kind"], lots: readonly ReadLot[], total: string | undefined): ReceivingLots | null {
  const items = lots.filter(lot => kind === "receipt" || lot.batch).map(lot => ({
    sku: lot.sku, ean: lot.ean, name: lot.name, order: lot.order, quantity: plainNumber(lot.quantity), boxes: plainNumber(lot.boxes), pallets: plainNumber(lot.pallets),
    lot: lot.batch, manufactured: lot.manufactured || null, expiry: lot.expiry || null, fact: plainNumber(lot.fact), remark: lot.remark, certain: lot.certain,
  }));
  return items.length ? receivingLots(kind, items, items.length === lots.length ? plainNumber(total ?? "") : null) : null;
}

/** The one requisite kept of a receiving sheet: it is the warehouse's own record, not a document of the cargo. */
const RECEIPT_FIELDS = new Set(["pallet_count"]);

/**
 * A proposal from the fields a reader returned (Claude), in the same shape as the text rules produce. `filedAs` is what
 * the employee filed the document as when the stored kind does not say it (WAREHOUSE_RECEIPT).
 */
export function proposeFromRead(read: ReadDocument, hintedKind: string, filedAs?: string): OcrProposal {
  const receipt = filedAs === WAREHOUSE_RECEIPT || (hintedKind === "other" && read.kind === WAREHOUSE_RECEIPT);
  const sourceKind = hintedKind !== "other" ? hintedKind : receipt || read.kind === WAREHOUSE_RECEIPT ? "other" : read.kind;
  const data: Record<string, unknown> = {};
  const evidence: ExtractionResult["evidence"] = {};
  const lowConfidence: string[] = [];
  for (const field of read.fields) {
    const definition = SOURCE_FIELD_DEFINITIONS.find(item => item.key === field.key);
    const value = definition ? cleanFieldValue(field.key, field.value) : "";
    if (!definition || !value || (receipt && !RECEIPT_FIELDS.has(field.key))) continue;
    // Only the transport order says who is paid for the transport.
    if (field.key === "freight_payee" && sourceKind !== "transport_order") continue;
    data[field.key] = definition.type === "number" ? Number(value) : value;
    evidence[field.key] = { label: definition.label, value, confidence: field.certain ? READ_CERTAIN : READ_UNCERTAIN };
    if (!field.certain) lowConfidence.push(field.key);
  }
  const card: CardFields = {};
  for (const field of read.card) {
    card[field.key] = { value: field.value, confidence: field.certain ? READ_CERTAIN : READ_UNCERTAIN, ...(field.key === "amount" ? { currency: field.currency } : {}) };
  }
  if (read.language) card.language = { value: read.language, confidence: READ_CERTAIN };
  // The goods lines of an invoice (16.12.2026), in the shape of the electronic invoice's lines: they only propose the
  // goods of the shipment; an employee checks and confirms every line on the «Товары» tab.
  if (sourceKind === "invoice" && read.lines?.length) data.invoice_items = invoiceItemsFromRead(read.lines);
  // Batches of a packing list and the lines of a receiving sheet (30.12.2026) fill in the receiving form.
  const lots = read.lots?.length && (receipt || sourceKind === "specification") ? receivingLotsFromRead(receipt ? "receipt" : "packing", read.lots, read.lotsTotal) : null;
  if (lots) data.receiving_lots = lots;
  const result: ExtractionResult = { data, evidence, conflicts: [], ...(Object.keys(card).length ? { card } : {}) };
  if (!recognizedFieldCount(data)) {
    return { sourceKind, result, status: "needs_review", lowConfidence, confidence: null, error: "Документ прочитан, но реквизитов поставки в нём не найдено: проверьте, к этой ли поставке он относится" };
  }
  const uncertain = lowConfidence.length > 0 || extractionNeedsReview(data);
  return { sourceKind, result, status: uncertain ? "needs_review" : "extracted", lowConfidence, confidence: null,
    error: lowConfidence.length ? `Плохо читаются: ${lowConfidence.map(key => evidence[key].label).join(", ")}. Сверьте с оригиналом.` : null };
}

export function proposeFromOcr(ocr: OcrResult, hintedKind: string, filedAs?: string): OcrProposal {
  if (ocr.read) return proposeFromRead(ocr.read, hintedKind, filedAs);
  const result = extractShipmentFields(ocr.text, { fromOcr: true, hintedKind });
  const sourceKind = detectShipmentSourceKind(ocr.text, hintedKind);
  const documentConfidence = ocr.confidence;
  const lowConfidence: string[] = [];
  for (const [field, evidence] of Object.entries(result.evidence)) {
    const measured = valueConfidence(evidence.value, ocr.words);
    // A text read from a picture can never be more certain than the pattern that found it, nor than the engine's own score.
    const base = measured ?? documentConfidence ?? 0.6;
    evidence.confidence = round(Math.min(evidence.confidence, base));
    if (evidence.confidence < LOW_CONFIDENCE) lowConfidence.push(field);
  }
  // The card read from a picture is never more certain than the picture itself.
  for (const value of Object.values(result.card ?? {})) if (value) value.confidence = round(Math.min(value.confidence, documentConfidence ?? 0.6));
  if (!recognizedFieldCount(result.data)) {
    const knownType = ["invoice", "specification", "waybill", "contract", "transport_order", "vehicle_document", "driver_document"].includes(sourceKind);
    if (knownType && ocr.text.trim()) {
      return { sourceKind, result, status: "needs_review", lowConfidence, confidence: documentConfidence, error: "Текст прочитан, но реквизиты не найдены: сверьте оригинал и введите данные вручную" };
    }
    return { sourceKind, result, status: "failed", lowConfidence, confidence: documentConfidence, error: "Текст прочитан, но реквизиты не найдены: проверьте качество скана или введите данные вручную" };
  }
  const missingCmrNumber = sourceKind === "waybill" && /cmr|samochodowy/iu.test(ocr.text) && !result.data.cmr_number;
  const uncertain = extractionNeedsReview(result.data) || missingCmrNumber || lowConfidence.length > 0 || (documentConfidence !== null && documentConfidence < LOW_CONFIDENCE);
  return { sourceKind, result, status: uncertain ? "needs_review" : "extracted", lowConfidence, confidence: documentConfidence, error: missingCmrNumber ? "Номер CMR не прочитан. Сверьте номер и остальные реквизиты с оригиналом." : null };
}
