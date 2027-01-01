// The card of a document from its text (owner request 13.12.2026, item 4): number, date, validity, amount with currency
// and language. The recognition stores them in extracted_data.document_card; after it, autofill_document_card
// (202612130100) writes them into the empty fields of the card with a «проверьте» mark. Labels in Russian, English
// and German (the languages of the suppliers' documents); dates as 01.12.2026, 2026-12-01, 1 December 2026, Dec 1, 2026.

// `rule` marks an amount read outside an invoice (a transport order, a payment invoice, an act — 20.12.2026): cardValues
// keeps it only for those document types.
export type CardValue = { value: string; confidence: number; currency?: string; rule?: "freight" | "payable" };
export type CardFields = Partial<Record<"document_number" | "document_date" | "valid_until" | "amount" | "language", CardValue>>;

const MONTHS: Array<[RegExp, number]> = [
  [/^(?:jan|янв|jän)/u, 1], [/^(?:feb|фев)/u, 2], [/^(?:mar|мар|mär)/u, 3], [/^(?:apr|апр)/u, 4], [/^(?:may|ма[йя]|mai)/u, 5],
  [/^(?:jun|июн)/u, 6], [/^(?:jul|июл)/u, 7], [/^(?:aug|авг)/u, 8], [/^(?:sep|сен)/u, 9], [/^(?:oct|окт|okt)/u, 10],
  [/^(?:nov|ноя)/u, 11], [/^(?:dec|дек|dez)/u, 12],
];
const MONTH_WORD = String.raw`[A-Za-zА-Яа-яЁёäÄ]{3,9}\.?`;
// One date in any of the supported shapes; the parser below decides what it means.
export const DATE = String.raw`(\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{2,4}|\d{1,2}\.?\s+${MONTH_WORD}\s+\d{4}|${MONTH_WORD}\s+\d{1,2},?\s+\d{4})`;

function valid(year: number, month: number, day: number) {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1) return null;
  return date.toISOString().slice(0, 10);
}
function month(word: string) {
  const lower = word.toLocaleLowerCase("ru").replace(".", "");
  return MONTHS.find(([pattern]) => pattern.test(lower))?.[1] ?? null;
}

/** A printed date as ISO: «01.12.2026», «1/12/26», «2026-12-01», «1 декабря 2026», «Dec 1, 2026». Day before month,
 *  unless the first number cannot be a month day order (13/01 is 13 January, 01/13 is 13 January too). */
export function parseCardDate(raw: string): string | null {
  const text = raw.trim();
  let m = text.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/u);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = text.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{2,4})$/u);
  if (m) {
    const year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    const a = +m[1], b = +m[2];
    return b > 12 && a <= 12 ? valid(year, a, b) : valid(year, b, a);
  }
  m = text.match(/^(\d{1,2})\.?\s+(\S+)\s+(\d{4})$/u);
  if (m) { const mm = month(m[2]); return mm ? valid(+m[3], mm, +m[1]) : null; }
  m = text.match(/^(\S+)\s+(\d{1,2}),?\s+(\d{4})$/u);
  if (m) { const mm = month(m[1]); return mm ? valid(+m[3], mm, +m[2]) : null; }
  return null;
}

/** «1.234,56», «1,234.56», «1 234,56», «1'234.56», «1234» → «1234.56» with two decimals at most. */
export function parseCardAmount(raw: string): string | null {
  const text = raw.replace(/[\s'  ]/gu, "");
  if (!/^\d(?:[\d.,]*\d)?$/u.test(text)) return null;
  const lastComma = text.lastIndexOf(","), lastDot = text.lastIndexOf(".");
  let whole = text, fraction = "";
  if (lastComma >= 0 || lastDot >= 0) {
    const mark = lastComma > lastDot ? "," : ".", other = mark === "," ? "." : ",";
    const at = Math.max(lastComma, lastDot), after = text.slice(at + 1);
    // The last mark is the decimal one when it occurs once and is not followed by exactly three digits — unless the
    // other mark is used too («1.234,56», «1,234.56»). «1.234» and «12,500» are thousands.
    const decimal = text.split(mark).length === 2 && (after.length !== 3 || text.includes(other));
    whole = (decimal ? text.slice(0, at) : text).split(mark).join("").split(other).join("");
    fraction = decimal ? after : "";
  }
  if (!/^\d+$/u.test(whole) || (fraction && !/^\d+$/u.test(fraction))) return null;
  const value = Number(fraction ? `${whole}.${fraction}` : whole);
  if (!Number.isFinite(value) || value <= 0 || value >= 1e13) return null;
  return String(Math.round(value * 100) / 100);
}

const CURRENCY_SIGNS: Record<string, string> = { "€": "EUR", "$": "USD", "₽": "RUB", "₸": "KZT", "¥": "CNY", "£": "GBP" };
const CURRENCY = String.raw`(EUR|USD|RUB|KZT|CNY|GBP|TRY|PLN|€|\$|₽|₸|¥|£)`;
const currencyCode = (value: string | undefined) => value ? CURRENCY_SIGNS[value] ?? value.toUpperCase() : undefined;
// Currency words of Russian payment documents («100 000 тенге»), for the amounts outside invoices only.
const CURRENCY_WORDS: Array<[RegExp, string]> = [[/^(?:тенге|тг)/iu, "KZT"], [/^(?:руб)/iu, "RUB"], [/^(?:евро)/iu, "EUR"], [/^(?:долл)/iu, "USD"], [/^(?:юан)/iu, "CNY"]];
// A whole word only: «тг» is not the one inside «отгрузка».
const CURRENCY_ANY = String.raw`(?<!\p{L})(EUR|USD|RUB|KZT|CNY|GBP|TRY|PLN|€|\$|₽|₸|¥|£|тенге|тг|руб\p{L}*|евро|долл\p{L}*|юан\p{L}*)(?!\p{L})`;
const anyCurrencyCode = (value: string | undefined) => value ? CURRENCY_WORDS.find(([word]) => word.test(value))?.[1] ?? currencyCode(value) : undefined;
const PAYABLE = String.raw`(?:итого\s+к\s+оплате|всего\s+к\s+оплате|сумма\s+к\s+оплате|к\s+оплате|итого|всего|grand\s+total|total\s+amount(?:\s+due)?|amount\s+due|total)`;
const FREIGHT = String.raw`(?:стоимость\s+(?:перевозки|транспортн\S*\s+услуг|услуг)|сумма\s+договора|ставка|фрахт|freight(?:\s+(?:rate|charge|cost))?|transport\s+(?:price|cost|rate))`;

/** The amount of a payment document outside an invoice: the first freight line (transport order), else the largest
 *  «итого/к оплате» line. The currency is the one on the line, else the most frequent in the text. */
function payableAmount(text: string, kind: string): CardValue | undefined {
  const line = (label: string) => new RegExp(String.raw`(?:^|[^\p{L}])${label}[^\n\d€$₽₸¥£]{0,30}?(?:${CURRENCY_ANY})?\s*([0-9][0-9 .,' ]*[0-9])\s*(?:${CURRENCY_ANY})?`, "giu");
  const mentioned = [...text.matchAll(new RegExp(CURRENCY_ANY, "giu"))].map(match => anyCurrencyCode(match[1])).filter(Boolean);
  const common = mentioned.sort((a, b) => mentioned.filter(x => x === b).length - mentioned.filter(x => x === a).length)[0];
  const value = (match: RegExpMatchArray, rule: "freight" | "payable"): CardValue | undefined => {
    // «к оплате до 25.12.2026» is a date, not an amount.
    const amount = parseCardDate((match[2] ?? "").trim()) ? null : parseCardAmount(match[2] ?? ""), currency = anyCurrencyCode(match[1] ?? match[3]) ?? common;
    return amount && currency ? { value: amount, currency, confidence: 0.5, rule } : undefined;
  };
  if (kind === "transport_order") {
    for (const match of text.matchAll(line(FREIGHT))) { const found = value(match, "freight"); if (found) return found; }
  }
  let best: CardValue | undefined;
  for (const match of text.matchAll(line(PAYABLE))) {
    const found = value(match, "payable");
    if (found && (!best || Number(found.value) > Number(best.value))) best = found;
  }
  return best;
}

// Title words of a document whose number follows «No.» / «Nr.» / «№»: the number of the document itself, not of an
// order or a contract it refers to.
const TITLES: Record<string, string> = {
  invoice: String.raw`(?:commercial\s+|proforma\s+|tax\s+)?invoice|rechnung|инвойс|сч[её]т[- ]?фактур[аы]|сч[её]т`,
  specification: String.raw`packing\s+list|packliste|упаковочн\S*\s+лист|спецификаци\S*|specification|delivery\s+note|despatch\s+note|dispatch\s+note|lieferschein`,
  waybill: String.raw`cmr|consignment\s+note|frachtbrief|товарно[- ]транспортн\S*\s+накладн\S*|ттн|накладн\S*|waybill`,
  contract: String.raw`contract|agreement|vertrag|контракт|договор`,
  transport_order: String.raw`договор[- ]заявк\S*|заявк\S*|transport\s+order|order`,
  other: String.raw`certificate|zertifikat|сертификат|declaration|декларац\S*|letter|письм\S*|document|документ`,
};
const NUMBER_SIGN = String.raw`(?:no\.?|nr\.?|number|num\.?|№|#|n°|nummer)`;
// A number has a digit somewhere: «Invoice to: …» is not a number.
const NUMBER_VALUE = String.raw`((?=[A-ZА-Я0-9/_.-]*\d)[A-ZА-Я0-9][A-ZА-Я0-9/_.-]{0,39})`;

function firstMatch(text: string, expressions: RegExp[]): RegExpMatchArray | null {
  for (const expression of expressions) { const match = text.match(expression); if (match) return match; }
  return null;
}

/** Card fields from the text of a document. `kind` — the source kind of the recognition (invoice, waybill…). */
export function readCardFields(rawText: string, kind = "other"): CardFields {
  const text = rawText.replace(/\r/gu, "\n").replace(/[\t ]+/gu, " ");
  const head = text.split("\n").slice(0, 60).join("\n");
  const fields: CardFields = {};
  const own = TITLES[kind] ?? TITLES.other;

  // Number: after the document's own title («Invoice No. 12», «CMR № 5»), else after any title in the first lines.
  const titled = (titles: string) => new RegExp(String.raw`(?:^|[^\p{L}])(?:${titles})\s*${NUMBER_SIGN}?\s*[:.]?\s*${NUMBER_VALUE}`, "imu");
  const signed = (titles: string) => new RegExp(String.raw`(?:^|[^\p{L}])(?:${titles})\s*${NUMBER_SIGN}\s*[:.]?\s*${NUMBER_VALUE}`, "imu");
  const ownNumber = firstMatch(head, [signed(own), titled(own)]);
  const anyNumber = ownNumber ?? firstMatch(head, [signed(Object.values(TITLES).join("|"))]);
  const number = anyNumber?.[1]?.replace(/[.,;:-]+$/u, "");
  if (number && /\d/u.test(number) && !parseCardDate(number)) {
    fields.document_number = { value: number, confidence: ownNumber ? 0.8 : 0.6 };
  }

  // Date: «Invoice date», «Date of issue», «Дата», «Datum» with a date after it; else the date next to the number.
  // A due, delivery, loading or order date is not the date of the document.
  const dateLabel = String.raw`(?<!(?:due|delivery|expiry|expiration|loading|shipping|arrival|payment|order|production|manufacturing|best\s+before)\s)(?:(?:${own})\s+date|date\s+of\s+(?:issue|invoice)|issue\s+date|invoice\s+date|document\s+date|date|datum|rechnungsdatum|дата(?:\s+(?:документа|выдачи|составления|инвойса|сч[её]та))?|от)`;
  const dated = firstMatch(head, [new RegExp(String.raw`(?:^|[^\p{L}])${dateLabel}\s*[:.]?\s*${DATE}`, "imu")]);
  const nearNumber = anyNumber?.index !== undefined ? text.slice(anyNumber.index, anyNumber.index + 120).match(new RegExp(DATE, "u")) : null;
  const date = parseCardDate(dated?.[1] ?? "") ?? parseCardDate(nearNumber?.[1] ?? "");
  if (date) fields.document_date = { value: date, confidence: dated ? 0.8 : 0.6 };

  // Validity: only words that mean the document itself («valid until», «действителен до»), never «годен до» of goods.
  const validity = text.match(new RegExp(String.raw`(?:valid\s+(?:until|till|to|thru|through)|validity|expiry\s+date|expiration\s+date|expires(?:\s+on)?|gültig\s+bis|действителен\s+до|действительно\s+до|срок\s+действия(?:\s+до)?)\s*[:.]?\s*${DATE}`, "iu"));
  const until = parseCardDate(validity?.[1] ?? "");
  if (until) fields.valid_until = { value: until, confidence: 0.75 };

  // Amount of an invoice: the largest «total» line with a currency (a subtotal is never larger than the total).
  if (kind === "invoice") {
    const totals = [...text.matchAll(new RegExp(String.raw`(?:grand\s+total|total\s+amount(?:\s+due)?|amount\s+due|invoice\s+total|total|gesamtbetrag|endbetrag|summe|итого(?:\s+к\s+оплате)?|всего\s+к\s+оплате|всего|сумма\s+к\s+оплате)[^\n\d€$₽₸¥£]{0,30}?${CURRENCY}?\s*([0-9][0-9 .,' ]*[0-9])\s*${CURRENCY}?`, "giu"))];
    const documentCurrency = [...text.matchAll(new RegExp(CURRENCY, "gu"))].map(match => currencyCode(match[1])).filter(Boolean);
    const common = documentCurrency.sort((a, b) => documentCurrency.filter(x => x === b).length - documentCurrency.filter(x => x === a).length)[0];
    let best: CardValue | undefined;
    for (const match of totals) {
      const amount = parseCardAmount(match[2] ?? "");
      const currency = currencyCode(match[1] ?? match[3]) ?? common;
      if (!amount || !currency) continue;
      if (!best || Number(amount) > Number(best.value)) best = { value: amount, currency, confidence: 0.6 };
    }
    if (best) fields.amount = best;
  } else if (kind === "transport_order" || kind === "other") {
    const amount = payableAmount(text, kind);
    if (amount) fields.amount = amount;
  }

  // Language by letters: Kazakh letters, else Cyrillic, else Latin.
  const letters = text.replace(/[^\p{L}]/gu, "");
  if (letters.length >= 40) {
    const cyrillic = (letters.match(/[а-яё]/giu) ?? []).length, latin = (letters.match(/[a-z]/giu) ?? []).length;
    const kazakh = (letters.match(/[әғқңөұүһі]/giu) ?? []).length;
    const language = kazakh >= 5 && cyrillic > latin ? "kk" : cyrillic > latin * 2 ? "ru"
      : latin > cyrillic * 2 ? (/\b(?:the|and|of|invoice|total|date|delivery|goods)\b/iu.test(text) ? "en" : "other") : null;
    if (language) fields.language = { value: language, confidence: 0.7 };
  }
  return fields;
}

// What the specific rules of the recognition found is more reliable than the generic reading above.
const NUMBER_BY_TYPE: Record<string, string[]> = {
  invoice: ["invoice_number", "esf_number"], cmr: ["cmr_number"], ttn: ["ttn_number"], waybill: ["waybill_number", "cmr_number", "ttn_number"],
  packing_list: ["packing_list_number"], specification: ["packing_list_number"], supplier_contract: ["contract_number"],
  customer_contract: ["contract_number"], transport_order: ["contract_number", "order_number"],
};
const DATE_BY_TYPE: Record<string, string[]> = {
  invoice: ["invoice_date"], supplier_contract: ["contract_date"], customer_contract: ["contract_date"], transport_order: ["contract_date", "order_date"],
  cmr: ["shipping_date"], ttn: ["shipping_date"], waybill: ["shipping_date"],
};

// Document types whose amount may come from the reading outside invoices (expenses from documents, 20.12.2026).
const PAYABLE_TYPES = new Set(["transport_order", "payment_invoice", "act"]);

/** The number and the date of a goods declaration from its own form parser (customs.ts): the rate of the purchase is taken
 *  on that date, so the card must not stay empty. An export or a transit declaration is not a goods declaration. */
function declarationCard(data: Record<string, unknown> | null | undefined): CardFields {
  const record = data?.customs_record as { kind?: unknown; fields?: unknown } | null | undefined;
  if (!record || typeof record !== "object" || record.kind !== "declaration" || !Array.isArray(record.fields)) return {};
  const field = (label: string) => (record.fields as Array<{ label?: unknown; value?: unknown } | null>).find(item => item?.label === label)?.value;
  const number = field("Номер декларации"), date = field("Дата регистрации (из номера ДТ)"), result: CardFields = {};
  if (typeof number === "string" && /^\d{5,8}\/\d{6}\/\d{7}$/u.test(number)) result.document_number = { value: number, confidence: 0.95 };
  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(date)) result.document_date = { value: date, confidence: 0.95 };
  return result;
}

/** The values for the card of a document of type `typeCode` from what its recognition stored. */
export function cardValues(data: Record<string, unknown> | null | undefined, typeCode: string): CardFields {
  const stored = data?.document_card && typeof data.document_card === "object" ? data.document_card as CardFields : {};
  const result: CardFields = {};
  for (const key of ["document_number", "document_date", "valid_until", "amount", "language"] as const) {
    const value = stored[key];
    if (value && typeof value === "object" && typeof value.value === "string") result[key] = value;
  }
  if (result.amount?.rule && !PAYABLE_TYPES.has(typeCode)) delete result.amount;
  const pick = (fields: string[] | undefined) => fields?.map(field => data?.[field]).find(value => typeof value === "string" && value.trim());
  const number = pick(NUMBER_BY_TYPE[typeCode]);
  if (typeof number === "string" && /\d/u.test(number)) result.document_number = { value: number.trim().slice(0, 120), confidence: 0.85 };
  const date = pick(DATE_BY_TYPE[typeCode]);
  const iso = typeof date === "string" ? (/^\d{4}-\d{2}-\d{2}$/u.test(date) ? date : parseCardDate(date)) : null;
  if (iso) result.document_date = { value: iso, confidence: 0.85 };
  return typeCode === "customs_declaration" ? { ...result, ...declarationCard(data) } : result;
}
