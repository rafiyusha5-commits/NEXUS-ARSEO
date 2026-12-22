import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { journalIndex, journalItem, journalObjectList, journalSearch, type JournalDocument, type JournalObject } from "../../src/lib/documents/journal.ts";

const today = "2026-12-22";
const doc = (id: string, patch: Partial<JournalDocument> = {}): JournalDocument => ({ id, typeName: "Инвойс", category: "commercial", title: `Файл ${id}`, number: null, date: null, validUntil: null,
  vehicles: [], rejected: false, reading: "confirmed", autofilled: [], notes: [], typeId: "inv", status: "uploaded", archived: false, createdAt: `2026-12-0${id.charCodeAt(0) % 9 + 1}`, links: [], ...patch });
const shipment: JournalObject = { key: "shipment:s1", label: "IMP-014", href: "/shipments/s1" };
const party: JournalObject = { key: "supplier:c1", label: "Пример Фудс", href: "/counterparties/c1" };
const objects = new Map<string, JournalObject>([["shipment:s1", shipment], ["shipment_transport:t1", shipment], ["supplier:c1", party], ["product:p1", { key: "product:p1", label: "403747 · Драже", href: "/products/p1" }],
  ["shipment:s2", { key: "shipment:s2", label: "Поставка: нет доступа", href: null }]]);

describe("the journal of documents by what they belong to (owner decision 22.12.2026)", () => {
  it("puts a document of a vehicle with its shipment, and a counterparty on one shelf as customer and supplier", () => {
    const index = journalIndex([doc("a", { links: [{ type: "shipment", id: "s1" }, { type: "shipment_transport", id: "t1" }] }), doc("b", { links: [{ type: "shipment_transport", id: "t1" }] }),
      doc("c", { links: [{ type: "customer", id: "c1" }] }), doc("d", { links: [{ type: "supplier", id: "c1" }] })], objects, today);
    assert.deepEqual(index.sections.map(section => [section.name, section.rows.map(row => [row.title, row.line, row.mark, row.href])]), [
      ["Поставки", [["IMP-014", "2 документа", "ok", "/shipments/s1?tab=documents"]]],
      ["Покупатели и поставщики", [["Пример Фудс", "2 документа", "ok", "/documents?object=supplier:c1"]]]]);
    assert.equal(index.attention, 0); assert.equal(index.documents, 4);
  });

  it("says on the shelf what waits there and counts shelves, not documents; the ones that need a person are first", () => {
    const index = journalIndex([doc("a", { links: [{ type: "product", id: "p1" }] }), doc("b", { links: [{ type: "supplier", id: "c1" }], validUntil: "2026-12-01" }), doc("c", { links: [{ type: "supplier", id: "c1" }], validUntil: "2026-12-30" }),
      doc("d", { links: [{ type: "shipment", id: "s1" }], reading: "review" }), doc("e", { links: [{ type: "shipment", id: "s1" }], reading: "failed" }), doc("f")], objects, today);
    assert.deepEqual(index.sections.flatMap(section => section.rows.map(row => [section.name, row.mark, row.why])), [
      ["Поставки", "check", ["ждут проверки: 2 документа"]],
      ["Покупатели и поставщики", "need", ["срок истёк: 1 документ", "срок истекает: 1 документ"]],
      ["Товары", "ok", []], ["Без привязки", "need", ["Укажите, к чему относится"]]]);
    assert.equal(index.attention, 3);
  });

  it("keeps a document in reach when the employee may not see what it is linked to", () => {
    const index = journalIndex([doc("a", { links: [{ type: "shipment", id: "s2" }] })], objects, today);
    assert.equal(index.sections[0].rows[0].href, "/documents?object=shipment:s2");
    assert.deepEqual(journalObjectList([doc("a", { links: [{ type: "shipment", id: "s2" }] })], "shipment:s2", objects, today).ready[0].items.map(item => item.href), ["/documents/a"]);
  });

  it("opens an unchecked reading in its shipment and any other document on its card", () => {
    const links = [{ type: "shipment", id: "s1" }];
    assert.equal(journalItem(doc("a", { links, reading: "review" }), objects, today).href, "/shipments/s1?tab=documents&doc=a");
    assert.equal(journalItem(doc("a", { links }), objects, today).href, "/documents/a");
    assert.equal(journalItem(doc("a", { reading: "review" }), objects, today).href, "/documents/a");
    const archived = journalItem(doc("a", { links, archived: true, validUntil: "2026-01-01", number: "12" }), objects, today);
    assert.equal(archived.mark, "ok", "an archived document asks for nothing"); assert.match(archived.line, /^IMP-014 · № 12 .*в архиве$/);
  });

  it("finds by the document and by what it belongs to, the newest first", () => {
    const documents = [doc("a", { links: [{ type: "shipment", id: "s1" }], number: "PI-7" }), doc("b", { links: [{ type: "supplier", id: "c1" }], typeName: "Договор", typeId: "contract" }), doc("c", { validUntil: "2026-12-24" })];
    const ids = (filter: Parameters<typeof journalSearch>[1]) => journalSearch(documents, filter, objects, today).items.map(item => item.documentId);
    assert.deepEqual(ids({ query: "imp 014" }), ["a"]); assert.deepEqual(ids({ query: "пример договор" }), ["b"]); assert.deepEqual(ids({ query: "PI-7" }), ["a"]);
    assert.deepEqual(ids({}), [...documents].sort((x, y) => y.createdAt.localeCompare(x.createdAt)).map(item => item.id));
    assert.deepEqual(ids({ typeId: "contract" }), ["b"]); assert.deepEqual(ids({ entity: "shipment" }), ["a"]); assert.deepEqual(ids({ expiring: true }), ["c"]);
  });
});
