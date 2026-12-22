import assert from "node:assert/strict";
import { test } from "node:test";
import type { ListedDocument } from "../../src/lib/documents/todo-list.ts";
import { saleDocumentList } from "../../src/lib/sales/sale-document-list.ts";

const document = (id: string, extra: Partial<ListedDocument> = {}): ListedDocument => ({ id, typeId: "t", typeName: "Накладная", category: "shipping", title: "Накладная", number: id, date: "2026-12-01",
  validUntil: null, vehicles: [], rejected: false, reading: "none", autofilled: [], notes: [], ...extra } as ListedDocument);
const base = { tab: "/sales/S?tab=documents", letters: [], letterNeeded: false, canPrepare: true, own: [], client: [], today: "2026-12-22" };

test("a letter the order cannot ship without is the first thing to do", () => {
  const list = saleDocumentList({ ...base, letterNeeded: true, client: [document("c", { typeName: "Договор", category: "commercial", validUntil: "2026-12-01" })] });
  assert.deepEqual(list.todo.map(item => [item.title, item.mark, item.action]), [["Гарантийное письмо", "need", "Подготовить"], ["Договор", "need", "Обновить"]]);
  assert.equal(list.todo[0].href, "/sales/S?tab=documents&panel=letter");
  assert.match(list.todo[1].line, /^документ клиента/);
  assert.equal(saleDocumentList({ ...base, letterNeeded: true, canPrepare: false }).todo[0].action, "Открыть");
});

test("letters in work are to do, the others are ready and none is lost", () => {
  const letters = ["draft", "approved", "sent", "accepted", "rejected", "cancelled"].map(status => ({ id: status, letter_number: status.toUpperCase(), status }));
  const list = saleDocumentList({ ...base, letters });
  assert.deepEqual(list.todo.map(item => item.key), ["draft", "approved"]);
  assert.deepEqual(list.ready.map(group => [group.name, group.items.map(item => item.key)]), [["Гарантийные письма", ["sent", "accepted", "rejected", "cancelled"]]]);
  assert.equal(list.documents, 6);
});

test("a document of both the order and the client is shown once, as the order's", () => {
  const list = saleDocumentList({ ...base, own: [document("a")], client: [document("a"), document("b")] });
  assert.deepEqual(list.ready.map(group => [group.name, group.items.map(item => item.key)]), [["Перевозка", ["a"]], ["Документы клиента", ["b"]]]);
  assert.equal(list.documents, 2);
});
