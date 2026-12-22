// The common journal of documents (owner decision 22.12.2026): documents lie where they belong — a shipment, a customer
// or supplier, an order, a product, a warehouse — and what belongs nowhere is on its own shelf. Pure, display only.
import { matchesSearch } from "./search.ts";
import { documentItem, documentState, documentsCount, objectDocumentList, plural, type DocumentItem, type DocumentTodoList, type ListedDocument } from "./todo-list.ts";

export const JOURNAL_SECTIONS = ["Поставки", "Покупатели и поставщики", "Заказы и возвраты", "Товары", "Склады"] as const;
export type JournalSection = (typeof JOURNAL_SECTIONS)[number];
const SECTION_OF: Record<string, JournalSection> = {
  shipment: "Поставки", shipment_transport: "Поставки", supplier: "Покупатели и поставщики", customer: "Покупатели и поставщики", contract: "Покупатели и поставщики",
  sale: "Заказы и возвраты", customer_return: "Заказы и возвраты", product: "Товары", warehouse: "Склады",
};

/** What a link leads to: a vehicle is its shipment, a counterparty is one object as a customer and as a supplier. */
export type JournalObject = { key: string; label: string; href: string | null };
export type JournalDocument = ListedDocument & { typeId: string; status: string; archived: boolean; createdAt: string; links: readonly { type: string; id: string }[] };
export const linkKey = (link: { type: string; id: string }) => `${link.type === "customer" ? "supplier" : link.type}:${link.id}`;

const newest = (a: JournalDocument, b: JournalDocument) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
export const shipmentOf = (document: JournalDocument, objects: ReadonlyMap<string, JournalObject>) =>
  document.links.map(link => objects.get(linkKey(link))).find(object => object?.key.startsWith("shipment:") && object.href);

/** One document in a list of the journal. An unchecked reading is checked in its shipment, where the sheet and the
 *  readings are; everything else about a document is on its card. */
export function journalItem(document: JournalDocument, objects: ReadonlyMap<string, JournalObject>, today: string): DocumentItem {
  const state = document.archived ? { mark: "ok" as const, why: [], action: null, waits: false } : documentState(document, today);
  const shipment = state.waits ? shipmentOf(document, objects) : undefined;
  const item = documentItem(document, today, { ...state, href: shipment ? `${shipment.href}?tab=documents&doc=${document.id}` : `/documents/${document.id}` });
  const places = [...new Set(document.links.map(link => objects.get(linkKey(link))?.label).filter(Boolean))].join(", ");
  return { ...item, line: [places, item.line, document.archived && "в архиве"].filter(Boolean).join(" · "), search: `${item.search} ${places}` };
}

export type JournalIndex = { sections: { name: string; rows: DocumentItem[] }[]; attention: number; documents: number };

/** The shelves: a line per object with the number of its documents and what waits there. */
export function journalIndex(documents: readonly JournalDocument[], objects: ReadonlyMap<string, JournalObject>, today: string): JournalIndex {
  const shelves = new Map<string, { object: JournalObject; section: JournalSection; documents: Map<string, JournalDocument> }>();
  const loose: JournalDocument[] = [];
  for (const document of [...documents].sort(newest)) {
    let placed = false;
    for (const link of document.links) {
      const object = objects.get(linkKey(link)), section = SECTION_OF[link.type];
      if (!object || !section) continue;
      placed = true;
      const shelf = shelves.get(object.key) ?? { object, section, documents: new Map() };
      shelf.documents.set(document.id, document);
      shelves.set(object.key, shelf);
    }
    if (!placed) loose.push(document);
  }
  const rows = [...shelves.values()].map(({ object, section, documents: own }) => {
    const states = [...own.values()].map(document => documentState(document, today));
    const expired = states.filter(state => state.mark === "need").length, waiting = states.filter(state => state.waits).length;
    const expiring = [...own.values()].filter((document, index) => states[index].mark === "check" && document.validUntil && states[index].why.some(why => why.startsWith("Срок"))).length;
    const why = [
      expired && `срок истёк: ${documentsCount(expired)}`, expiring && `срок истекает: ${documentsCount(expiring)}`,
      waiting && `${plural(waiting, "ждёт", "ждут", "ждут")} проверки: ${documentsCount(waiting)}`,
    ].filter((text): text is string => Boolean(text));
    const item: DocumentItem = { key: object.key, mark: expired ? "need" : why.length ? "check" : "ok", title: object.label, line: documentsCount(own.size), why, action: null, waits: false, documentId: null,
      search: object.label, href: object.key.startsWith("shipment:") && object.href ? `${object.href}?tab=documents` : `/documents?object=${object.key}` };
    return { section, item };
  });
  // Inside a shelf the newest document decides the order; what waits for a person is on top.
  const sections: JournalIndex["sections"] = JOURNAL_SECTIONS.map(name => ({ name: name as string, rows: rows.filter(row => row.section === name).map(row => row.item)
    .sort((a, b) => Number(a.mark === "ok") - Number(b.mark === "ok")) }));
  sections.push({ name: "Без привязки", rows: loose.map(document => {
    const item = journalItem(document, objects, today);
    return { ...item, mark: "need" as const, why: [...item.why, "Укажите, к чему относится"], action: null };
  }) });
  return { sections: sections.filter(section => section.rows.length), documents: documents.length,
    attention: sections.reduce((sum, section) => sum + section.rows.filter(row => row.mark !== "ok").length, 0) };
}

/** Documents of one shelf, as in every other place with documents. */
export function journalObjectList(documents: readonly JournalDocument[], key: string, objects: ReadonlyMap<string, JournalObject>, today: string): DocumentTodoList {
  const own = documents.filter(document => document.links.some(link => linkKey(link) === key || objects.get(linkKey(link))?.key === key));
  const hrefs = new Map(own.map(document => [document.id, journalItem(document, objects, today).href!]));
  return objectDocumentList(own, { today, href: id => hrefs.get(id)! });
}

export type JournalFilter = { query?: string; typeId?: string; entity?: string; status?: string; expiring?: boolean };
export const JOURNAL_LIMIT = 200;

/** A search, or an address with a filter from before 22.12.2026: found documents, the newest first. */
export function journalSearch(documents: readonly JournalDocument[], filter: JournalFilter, objects: ReadonlyMap<string, JournalObject>, today: string): { items: DocumentItem[]; found: number } {
  const items = [...documents].sort(newest).filter(document => (!filter.typeId || document.typeId === filter.typeId) && (!filter.status || document.status === filter.status)
    && (!filter.entity || document.links.some(link => link.type === filter.entity))).map(document => ({ document, item: journalItem(document, objects, today) }))
    .filter(({ document, item }) => matchesSearch(item.search, filter.query ?? "") && (!filter.expiring || (document.validUntil && item.why.some(why => why.startsWith("Срок")))));
  return { items: items.slice(0, JOURNAL_LIMIT).map(entry => entry.item), found: items.length };
}
