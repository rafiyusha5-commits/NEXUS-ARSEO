// Suggested document type of a file in a shipment's Drive folder (2026-11-22). Order folders keep their
// documents in subfolders — «Закуп», «Перевозка», «Растаможка» (with «Результат растаможки»), «ЧЗ», «Стикеры».
// The file name decides first; the subfolder only when the name says nothing. A suggestion is never saved by
// itself: the employee sees it preselected and confirms or changes it before upload.

export type TypeSuggestion = { code: string; reason: string };

const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase("ru").replace(/ё/g, "е");

// Order matters: the first rule that matches wins.
const NAME_RULES: { code: string; reason: string; pattern: RegExp }[] = [
  { code: "transport_order", reason: "в имени «договор-заявка»", pattern: /договор[\s-]*заявк|заявк[аи]?\s+на\s+перевоз|transport\s*order/ },
  { code: "cmr", reason: "в имени «CMR»", pattern: /(?<![\p{L}])(cmr|смр)(?![\p{L}])/u },
  // «ДС» in a file name is a declaration of conformity (owner, 16.12.2026), not a supplementary agreement.
  { code: "conformity_declaration", reason: "в имени «ДС» или декларация о соответствии", pattern: /(?<![\p{L}])дс(?![\p{L}])|декларац\p{L}*\s+о\s+соответстви|declaration\s+of\s+conformity/u },
  { code: "certificate", reason: "в имени сертификат", pattern: /сертификат|certificate|(?<![\p{L}])(еаэс|eac)(?![\p{L}])/u },
  // The rate of the purchase, the stage and the duty follow the import declaration only. The export declaration of the
  // supplier, a transit one and the declaration of the customs value («ДТС») are other customs papers.
  { code: "customs_document", reason: "в имени экспортная или транзитная декларация, «ДТС»", pattern: /(?:экспортн|транзитн)\p{L}*\s+(?:таможенн\p{L}*\s+)?деклар|(?:export|transit)\s+(?:customs\s+)?declaration|(?<![\p{L}])дтс(?![\p{L}])|деклар\p{L}*\s+таможенн\p{L}*\s+стоимост/u },
  { code: "customs_declaration", reason: "в имени «ДТ» или декларация", pattern: /(?<![\p{L}])(дт|гтд)(?![\p{L}])|декларац|declaration/u },
  { code: "packing_list", reason: "в имени упаковочный лист", pattern: /упаковочн|packing/ },
  { code: "specification", reason: "в имени спецификация", pattern: /специфик|specification/ },
  { code: "invoice", reason: "в имени инвойс или счёт", pattern: /инвойс|invoice|proforma|проформ|счет[\s-]*фактур/ },
  // The warehouse's sheet of a received truck (owner request 30.12.2026); an act of acceptance is another document.
  { code: "warehouse_receipt", reason: "в имени «приёмка» или «приход»", pattern: /(?<!(?<![\p{L}])акт\p{L}*\s+(?:сдачи[\s-]*)?)приемк|(?<![\p{L}])приход(?![\p{L}])/u },
  { code: "guarantee_letter", reason: "в имени гарантийное письмо", pattern: /гарантийн/ },
  { code: "snt", reason: "в имени «СНТ»", pattern: /(?<![\p{L}])снт(?![\p{L}])/u },
  { code: "ttn", reason: "в имени «ТТН»", pattern: /(?<![\p{L}])ттн(?![\p{L}])/u },
  { code: "waybill", reason: "в имени накладная", pattern: /накладн|waybill/ },
  { code: "marking_codes_file", reason: "в имени коды маркировки", pattern: /(?<![\p{L}])(чз|км)(?![\p{L}])|честн\p{L}*\s+знак|код\p{L}*\s+маркировк/u },
  { code: "sticker_layout", reason: "в имени стикер или макет", pattern: /стикер|sticker|макет/ },
  { code: "vehicle_document", reason: "в имени документ автомобиля", pattern: /техпаспорт|тех\.\s*паспорт|свидетельств\p{L}*\s+о\s+регистрац|(?<![\p{L}])стс(?![\p{L}])/u },
  { code: "driver_document", reason: "в имени документ водителя", pattern: /водител|удостоверени/ },
  { code: "supplier_contract", reason: "в имени контракт", pattern: /контракт|contract|договор\s+поставк/ },
];

// Subfolder names, from the innermost one outwards.
const FOLDER_RULES: { code: string; reason: string; pattern: RegExp }[] = [
  { code: "customs_declaration", reason: "в подпапке «Результат растаможки»", pattern: /результат\p{L}*\s+растаможк/u },
  { code: "marking_codes_file", reason: "в подпапке «ЧЗ»", pattern: /^(чз|честн\p{L}*\s+знак)$/u },
  { code: "sticker_layout", reason: "в подпапке «Стикеры»", pattern: /стикер/ },
];
// «Заявка …» alone may be anything; in the folder «Перевозка» it is the order to the carrier or the forwarder.
const TRANSPORT_FOLDER = /перевоз|транспорт/u;
const ORDER_NAME = /(?<![\p{L}])заявк/u;

/** The folders of a scanned file's path ("Растаможка / Результат растаможки / файл.pdf"), innermost first. */
function folders(path: string): string[] {
  const parts = path.split(" / ").map(part => normalize(part.trim())).filter(Boolean);
  return parts.slice(0, -1).reverse();
}

export function suggestDocumentType(path: string, name: string): TypeSuggestion | null {
  const title = normalize(name.replace(/\.[a-z0-9]{2,5}$/i, "")).replace(/[_]+/g, " ");
  for (const rule of NAME_RULES) if (rule.pattern.test(title)) return { code: rule.code, reason: rule.reason };
  if (ORDER_NAME.test(title) && folders(path).some(folder => TRANSPORT_FOLDER.test(folder))) return { code: "transport_order", reason: "заявка в папке перевозки" };
  for (const folder of folders(path)) for (const rule of FOLDER_RULES) if (rule.pattern.test(folder)) return { code: rule.code, reason: rule.reason };
  return null;
}

/**
 * The truck of a file from its folders: «1 машина ЗАКУП», «Машина 2», «2-я машина», «Truck 3», «Авто 1» (owner decision of
 * 09.12.2026: the order folder keeps the documents of each truck in its own subfolder). The innermost such folder wins.
 */
export function transportFolder(path: string): { number: number; folder: string } | null {
  for (const raw of path.split(" / ").slice(0, -1).reverse()) {
    const folder = normalize(raw.trim());
    const match = folder.match(/(?:^|[\s_(-])(\d{1,2})\s*(?:-?\s*(?:я|ая|ой|th|st|nd|rd))?\s*(?:машин|авто|фур|truck|trailer)\p{L}*/u)
      ?? folder.match(/(?:машин|авто|фур|truck)\p{L}*\s*(?:№|n|no\.?|#)?\s*(\d{1,2})(?!\d)/u);
    if (match) { const number = Number(match[1]); if (number >= 1 && number <= 50) return { number, folder: raw.trim() }; }
  }
  return null;
}
export const suggestTransportNumber = (path: string): number | null => transportFolder(path)?.number ?? null;

// What a page says it is, by its title. Each rule is looked for in the text; the one found nearest to the top wins, since
// the title of a document stands above any mention of the other documents (an invoice names its CMR further down).
const CONTENT_RULES: { code: string; reason: string; pattern: RegExp }[] = [
  { code: "transport_order", reason: "договор-заявка на перевозку", pattern: /договор[\s-]*заявк|заявк\p{L}*\s+на\s+перевоз|transport\s+order|заявка\s*\/\s*order(?!\p{L})|приложени\p{L}*\s+(?:№\s*\S+\s+)?к\s+договору\s+на\s+транспортн/u },
  { code: "cmr", reason: "международная накладная CMR", pattern: /international\s+consignment\s+note|mi[eę]dzynarodowy\s+samochodowy|lettre\s+de\s+voiture|internationaler\s+frachtbrief|международн\p{L}*\s+товарно[\s-]*транспортн|(?<![\p{L}])cmr(?![\p{L}])/u },
  { code: "packing_list", reason: "упаковочный лист", pattern: /packing\s*list|упаковочн\p{L}*\s+лист|packliste|lista\s+pakunkowa|specyfikacja\s+wysy/u },
  { code: "specification", reason: "спецификация", pattern: /спецификац|(?<![\p{L}])specification(?![\p{L}])/u },
  { code: "invoice", reason: "инвойс", pattern: /(?<![\p{L}])(?:commercial\s+|proforma\s+)?invoice(?![\p{L}])|инвойс|сч[её]т[\s-]*фактур|(?<![\p{L}])faktura(?![\p{L}])|(?<![\p{L}])rechnung(?![\p{L}])|(?<![\p{L}])lasku(?![\p{L}])/u },
  { code: "customs_declaration", reason: "декларация на товары", pattern: /декларац\p{L}*\s+на\s+товары|customs\s+declaration/u },
  { code: "certificate", reason: "сертификат или декларация о соответствии", pattern: /сертификат\p{L}*\s+соответстви|декларац\p{L}*\s+о\s+соответстви|certificate\s+of\s+(?:conformity|origin|analysis)|health\s+certificate/u },
  { code: "snt", reason: "сопроводительная накладная на товары", pattern: /сопроводительн\p{L}*\s+накладн\p{L}*\s+на\s+товар/u },
  { code: "ttn", reason: "товарно-транспортная накладная", pattern: /товарно[\s-]*транспортн\p{L}*\s+накладн/u },
  { code: "warehouse_receipt", reason: "лист приёмки", pattern: /лист\p{L}*\s+приемки|приемка\s+на\s+складе/u },
  { code: "driver_document", reason: "документ водителя", pattern: /водительск\p{L}*\s+удостоверен|driver'?s?\s+licen[cs]e|паспорт\s+водител/u },
  { code: "vehicle_document", reason: "документ на автомобиль", pattern: /свидетельств\p{L}*\s+о\s+регистрац\p{L}*\s+(?:транспортн|тс)|vehicle\s+registration|техпаспорт|technical\s+passport/u },
];

/** The kind of a document by the text of its page (text layer or OCR), or null when the page does not say. */
export function classifyDocumentText(text: string): TypeSuggestion | null {
  const page = normalize(text).replace(/\s+/g, " ");
  let best: { code: string; reason: string; at: number } | null = null;
  for (const rule of CONTENT_RULES) {
    const at = page.search(rule.pattern);
    // A CMR names the attached invoice and packing list; a word in the first lines is a title, later ones are mentions.
    if (at >= 0 && (!best || at < best.at)) best = { code: rule.code, reason: rule.reason, at };
  }
  return best ? { code: best.code, reason: `по содержимому: ${best.reason}` } : null;
}

/** Files uploaded by one press of «Загрузить выбранные»: each is downloaded and checked in turn. */
export const DRIVE_BATCH_LIMIT = 25;
