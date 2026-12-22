// «Сверка поставки» (2026-12-04): the shipment's documents compared with each other, field by field. Pure functions.
// A value two or more documents agree on is accepted by Nexus itself; a disagreement or a value found in a single
// document waits for the employee. Once every field of a document is accepted, the document is confirmed with the
// accepted values (confirmationPlan), so the card, the generated documents and the agent «Сверка» use them.
import { SOURCE_FIELD_DEFINITIONS, cleanFieldValue, comparableValue, isTransportScoped, sanitizeConfirmedSourceData, type SourceFieldDefinition } from "../document-extraction/rules.ts";

export type ReconcileSource = {
  id: string; title: string; kind: string; transportId: string | null; status: string;
  extracted: Record<string, unknown>; confirmed: Record<string, unknown>;
  /** The file's own title («Счёт на предоплату за перевозку.pdf»): tells a carrier's document from a supplier's. */
  fileTitle?: string;
};
/** keepEach: «Разные значения верны — у каждого своё» — every document keeps its own value. */
export type ReconcileDecision = { transportId: string | null; field: string; value: string; basis: Record<string, string>; auto: boolean; keepEach?: boolean; decidedAt?: string };
export type ReconcileCell = { sourceId: string; title: string; kind: string; value: string; key: string; read: string | null };
export type ReconcileOption = { value: string; key: string; sources: string[] };
export type ReconcileState = "accepted" | "agreed" | "conflict" | "single";
export type ReconcileRow = {
  /** field: what is compared (transport_contract_number for a carrier's contract); sourceField: the document's field. */
  id: string; transportId: string | null; field: string; sourceField: string; label: string; type: SourceFieldDefinition["type"];
  /** Documents may rightly differ here (contracts): «у каждого своё» is offered first. */
  keepDefault: boolean;
  cells: ReconcileCell[]; options: ReconcileOption[]; state: ReconcileState;
  /** The value most documents give; null on a tie. */
  suggestion: string | null;
  decision: ReconcileDecision | null;
  /** A decision exists, but a document now says something it did not cover. */
  reopened: boolean;
};

const definitions = new Map(SOURCE_FIELD_DEFINITIONS.map(field => [field.key, field]));
const ORDER = new Map(SOURCE_FIELD_DEFINITIONS.map((field, index) => [field.key, index]));
// «Номер договора» of a carrier's document is the transport contract, of the others the supply contract: compared apart.
const TRANSPORT_FIELDS: Record<string, string> = { contract_number: "transport_contract_number", contract_date: "transport_contract_date" };
const COMPARED = new Map<string, SourceFieldDefinition>([...definitions,
  ["contract_number", { key: "contract_number", label: "Номер договора поставки", type: "text" }],
  ["contract_date", { key: "contract_date", label: "Дата договора поставки", type: "date" }],
  ["transport_contract_number", { key: "transport_contract_number", label: "Номер договора перевозки", type: "text" }],
  ["transport_contract_date", { key: "transport_contract_date", label: "Дата договора перевозки", type: "date" }]]);
const KEEP_DEFAULT = new Set(["contract_number", "contract_date", "transport_contract_number", "transport_contract_date"]);
/** A carrier's document: a transport order, or a file whose title speaks of transport («Транспортный счёт», «перевозка»). */
export function isTransportDocument(source: Pick<ReconcileSource, "kind" | "title" | "fileTitle">) {
  return source.kind === "transport_order" || /перевоз|транспорт|freight|carrier|logist/iu.test(`${source.title} ${source.fileTitle ?? ""}`);
}
const READABLE = new Set(["extracted", "needs_review", "confirmed"]);

const text = (raw: unknown) => (typeof raw === "number" && Number.isFinite(raw)) ? String(raw) : typeof raw === "string" ? raw.trim() : "";
/** The form two readings are compared in: numbers by value («20 450,0» = «20450»), the rest as the extraction compares them. */
export function reconcileKey(field: string, value: string) {
  if (COMPARED.get(field)?.type === "number") {
    const parsed = Number(value.replace(/\s/g, "").replace(",", "."));
    if (Number.isFinite(parsed)) return String(parsed);
  }
  return comparableValue(field, value);
}
/** With one vehicle or none, the whole shipment is one scope: an unassigned document belongs to that vehicle. */
export function reconcileScope(field: string, transportId: string | null, vehicleCount: number) {
  return vehicleCount > 1 && isTransportScoped(field) ? transportId : null;
}
const rowId = (transportId: string | null, field: string) => `${transportId ?? "all"}:${field}`;

/**
 * What a document says now: the confirmed values of a confirmed document, the reading otherwise. A reading the current
 * rules would refuse (a heading read as a value, «2 3 Заказчик» for the carrier) is left out, so documents read before
 * the rule was added need no new reading.
 */
function values(source: ReconcileSource): Record<string, unknown> {
  if (source.status === "confirmed") return source.confirmed ?? {};
  return Object.fromEntries(Object.entries(source.extracted ?? {}).filter(([field, raw]) =>
    !definitions.has(field) || typeof raw !== "string" || cleanFieldValue(field, raw.trim()) !== ""));
}

function covered(decision: ReconcileDecision, cells: ReconcileCell[]) {
  const accepted = reconcileKey(decision.field, decision.value);
  return cells.every(cell => cell.key === accepted || (decision.basis[cell.sourceId] !== undefined && reconcileKey(decision.field, decision.basis[cell.sourceId]) === cell.key));
}

export function reconcileRows(sources: readonly ReconcileSource[], decisions: readonly ReconcileDecision[], vehicleCount: number): ReconcileRow[] {
  const rows = new Map<string, { transportId: string | null; field: string; sourceField: string; cells: ReconcileCell[] }>();
  for (const source of sources) {
    if (!READABLE.has(source.status)) continue;
    const data = values(source);
    for (const [field, raw] of Object.entries(data)) {
      if (!definitions.has(field)) continue;
      const value = text(raw);
      const key = value && reconcileKey(TRANSPORT_FIELDS[field] ?? field, value);
      if (!key) continue;
      const compared = TRANSPORT_FIELDS[field] && isTransportDocument(source) ? TRANSPORT_FIELDS[field] : field;
      const transportId = reconcileScope(field, source.transportId, vehicleCount);
      const id = rowId(transportId, compared);
      const row = rows.get(id) ?? { transportId, field: compared, sourceField: field, cells: [] };
      const reading = text(source.extracted?.[field]);
      row.cells.push({ sourceId: source.id, title: source.title, kind: source.kind, value, key,
        read: source.status === "confirmed" && reading && reconcileKey(compared, reading) !== key ? reading : null });
      rows.set(id, row);
    }
  }
  const byScope = new Map(decisions.map(decision => [rowId(decision.transportId, decision.field), decision]));
  return [...rows.entries()].map(([id, row]) => {
    const groups = new Map<string, ReconcileOption>();
    for (const cell of row.cells) {
      // A number is offered in one form («20450», not «20 450,0»), so the accepted value reads the same everywhere.
      const option = groups.get(cell.key) ?? { value: COMPARED.get(row.field)?.type === "number" ? cell.key : cell.value, key: cell.key, sources: [] };
      option.sources.push(cell.title);
      groups.set(cell.key, option);
    }
    const options = [...groups.values()].sort((a, b) => b.sources.length - a.sources.length);
    const suggestion = options.length > 1 && options[0].sources.length > options[1].sources.length ? options[0].value : options.length === 1 ? options[0].value : null;
    const decision = byScope.get(id) ?? null;
    const reopened = Boolean(decision && !covered(decision, row.cells));
    // Agreement needs documents of different kinds: two copies of one invoice do not check each other.
    const kinds = new Set(row.cells.map(cell => cell.kind)).size;
    const state: ReconcileState = decision && !reopened ? "accepted" : options.length > 1 ? "conflict" : kinds > 1 ? "agreed" : "single";
    const definition = COMPARED.get(row.field)!;
    return { id, transportId: row.transportId, field: row.field, sourceField: row.sourceField, label: definition.label, type: definition.type,
      keepDefault: KEEP_DEFAULT.has(row.field), cells: row.cells, options, state, suggestion, decision, reopened };
  }).sort((a, b) => (a.transportId ?? "").localeCompare(b.transportId ?? "") || (ORDER.get(a.sourceField) ?? 999) - (ORDER.get(b.sourceField) ?? 999) || a.field.localeCompare(b.field));
}

const basisOf = (row: ReconcileRow) => Object.fromEntries(row.cells.map(cell => [cell.sourceId, cell.value]));

/** The decisions Nexus takes itself: fields where every document that has them says the same. */
export function agreedDecisions(rows: readonly ReconcileRow[]): ReconcileDecision[] {
  return rows.filter(row => row.state === "agreed").map(row => ({ transportId: row.transportId, field: row.field, value: row.options[0].value, basis: basisOf(row), auto: true }));
}

/** «Всё верно» in a document: the values no other document has. Where documents differ the choice stays with «Сверка поставки». */
export function ownDecisions(rows: readonly ReconcileRow[], sourceId: string): ReconcileDecision[] {
  return rows.filter(row => row.state === "single" && row.cells.every(cell => cell.sourceId === sourceId))
    .map(row => ({ transportId: row.transportId, field: row.field, value: row.options[0].value, basis: basisOf(row), auto: false }));
}

/** The employee's choice for a row; only a value one of the documents gives can be chosen. */
export function chosenDecision(row: ReconcileRow, value: string): ReconcileDecision | null {
  const key = reconcileKey(row.field, value.trim());
  const option = row.options.find(candidate => candidate.key === key);
  return option ? { transportId: row.transportId, field: row.field, value: option.value, basis: basisOf(row), auto: false } : null;
}

/**
 * A value the employee typed. Numbers and dates are brought to the stored form; null when it cannot be one
 * (an empty value, too long, not a number for a weight, not a date).
 */
export function manualDecision(row: ReconcileRow, typed: string): ReconcileDecision | null {
  const raw = typed.trim();
  if (!raw || raw.length > 500) return null;
  let value = raw;
  if (row.type === "number") {
    const parsed = Number(raw.replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    value = String(parsed);
  } else if (row.type === "date") {
    const day = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(raw), iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : day ? [day[3], day[2].padStart(2, "0"), day[1].padStart(2, "0")] : [];
    if (!y || Number.isNaN(Date.parse(`${y}-${m}-${d}T00:00:00Z`)) || new Date(`${y}-${m}-${d}T00:00:00Z`).getUTCDate() !== Number(d)) return null;
    value = `${y}-${m}-${d}`;
  }
  return { transportId: row.transportId, field: row.field, value, basis: basisOf(row), auto: false };
}

/** The form value of «у каждого своё» on the page. */
export const KEEP_EACH = "__keep_each__";
/** «Разные значения верны — у каждого своё»: accepted without writing anything over the documents. */
export function keepEachDecision(row: ReconcileRow): ReconcileDecision {
  return { transportId: row.transportId, field: row.field, value: row.suggestion ?? row.options[0].value, basis: basisOf(row), auto: false, keepEach: true };
}

export type ConfirmStep = { extractionId: string; data: Record<string, string | number>; apply: boolean };

/**
 * Documents whose every field is accepted, with the data to confirm them with. Already confirmed documents whose data
 * would not change are left alone. The card is filled only when it may be changed and the document's vehicle is
 * known (an unassigned document of a shipment with several vehicles cannot be written to one of them).
 */
export function confirmationPlan(sources: readonly ReconcileSource[], rows: readonly ReconcileRow[], options: { canApply: boolean; vehicleCount: number }): ConfirmStep[] {
  const steps: ConfirmStep[] = [];
  for (const source of sources) {
    if (!READABLE.has(source.status) || !confirmable(source)) continue;
    const own = rows.filter(row => row.cells.some(cell => cell.sourceId === source.id));
    if (!own.length || own.some(row => row.state !== "accepted")) continue;
    // «У каждого своё» leaves the document's value as it is; any other decision writes the accepted value.
    const accepted = Object.fromEntries(own.filter(row => !row.decision!.keepEach).map(row => [row.sourceField, row.decision!.value]));
    const data = sanitizeConfirmedSourceData({ ...values(source), ...accepted });
    if (!Object.keys(data).length) continue;
    if (source.status === "confirmed" && sameData(sanitizeConfirmedSourceData(source.confirmed ?? {}), data)) continue;
    steps.push({ extractionId: source.id, data, apply: options.canApply && !(source.transportId === null && options.vehicleCount > 1) });
  }
  return steps;
}

/**
 * Only documents the ordinary confirmation covers. A customs document is confirmed by its own review (with a note and
 * the line matching); confirmed data with anything but requisites would lose it, because a confirmation replaces it.
 */
function confirmable(source: ReconcileSource) {
  if (source.extracted?.customs_record) return false;
  return source.status !== "confirmed" || Object.keys(source.confirmed ?? {}).every(key => definitions.has(key));
}

function sameData(a: Record<string, string | number>, b: Record<string, string | number>) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every(key => a[key] !== undefined && b[key] !== undefined && reconcileKey(key, String(a[key])) === reconcileKey(key, String(b[key])));
}

export type ReconcileSummary = { conflicts: number; singles: number; accepted: number; agreed: number; open: number };
export function reconcileSummary(rows: readonly ReconcileRow[]): ReconcileSummary {
  const count = (state: ReconcileState) => rows.filter(row => row.state === state).length;
  const conflicts = count("conflict"), singles = count("single");
  return { conflicts, singles, accepted: count("accepted"), agreed: count("agreed"), open: conflicts + singles };
}

/** A spreadsheet Nexus could not read as a document (plan-fact, self-inspection, customs calculation): kept with the
 * shipment, not part of the comparison and not an «unread document». */
export function isInternalTable(source: { status: string; kind: string; mimeType: string | null | undefined }) {
  return source.status === "failed" && source.kind === "other" && /spreadsheet|ms-excel|text\/csv/i.test(source.mimeType ?? "");
}

/** Document types that never take part in the comparison (owner decisions 16.12.2026): sticker layouts with the photos
 * of boxes and labels filed with them, and declarations of conformity, carry no requisites of the shipment. They stay
 * with the shipment, are not read and are not «unread documents». */
const OUTSIDE_RECONCILIATION = new Set(["sticker_layout", "conformity_declaration"]);
export function isOutsideReconciliation(typeCode: string | null | undefined) {
  return OUTSIDE_RECONCILIATION.has(typeCode ?? "");
}

const plural = (n: number, one: string, few: string, many: string) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};
export { plural as reconcilePlural };

export function describeOutcome(outcome: { decided: number; confirmed: number; errors: string[] }) {
  const parts = [outcome.decided ? `Принято ${plural(outcome.decided, "значение", "значения", "значений")}: ${outcome.decided}` : "Новых решений нет",
    outcome.confirmed ? `подтверждено ${plural(outcome.confirmed, "документ", "документа", "документов")}: ${outcome.confirmed}` : ""];
  return parts.filter(Boolean).join(", ") + (outcome.errors.length ? `. Не подтверждены: ${outcome.errors.join("; ")}` : ".");
}
