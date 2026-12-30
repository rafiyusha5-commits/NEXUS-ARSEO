import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { kitJournal } from "../../src/lib/documents/overview.ts";
import { documentGroup, objectDocumentList, nextToCheck, readingState, shipmentDocumentList, todoTitle, type ListedDocument } from "../../src/lib/documents/todo-list.ts";

const doc = (id: string, patch: Partial<ListedDocument> = {}): ListedDocument => ({ id, typeName: "Инвойс", category: "commercial", title: `Файл ${id}`, number: null,
  date: null, validUntil: null, vehicles: [], rejected: false, reading: "confirmed", autofilled: [], notes: [], ...patch });
const rule = (typeId: string, typeName: string, stageOrder: number, perVehicle = false) => ({ typeId, typeName, mandatory: true, stageName: "Этап", stageOrder, perVehicle });
const base = { shipmentId: "s", kit: kitJournal([], [], [], 3), documents: [] as ListedDocument[], findings: [], driveNew: 0, today: "2026-12-22", canUpload: true, canImport: true };
const finding = (patch: object) => ({ key: "k", code: "weight_mismatch", severity: "error" as const, message: "Вес брутто не сходится", ...patch });

describe("documents as a list of things to do (owner decision 22.12.2026)", () => {
  it("puts first what is needed now, then the Drive files, what is being read and what to check; the rest is ready", () => {
    const kit = kitJournal([rule("cmr", "CMR", 2, true), rule("dt", "Таможенная декларация", 9)],
      [{ id: "a", typeId: "inv", status: "uploaded" }], [{ id: "t1", sequenceNo: 1 }, { id: "t2", sequenceNo: 2 }], 3);
    const list = shipmentDocumentList({ ...base, kit, driveNew: 2, documents: [doc("a"), doc("b", { reading: "review", typeName: "Упаковочный лист", category: "shipping" }),
      doc("c", { reading: "pending" }), doc("d", { reading: "failed", typeName: "Сертификат", category: "quality" })] });
    assert.deepEqual(list.todo.map(item => [item.mark, item.title, item.action]), [
      ["need", "CMR · машина №1", "Загрузить"], ["need", "CMR · машина №2", "Загрузить"], ["new", "2 новых файла в папке Google Drive", "Загрузить"],
      ["reading", "Инвойс", null], ["check", "Сертификат", "Проверить"], ["check", "Упаковочный лист", "Проверить"]]);
    assert.equal(list.todo[1].href, "/shipments/s?tab=documents&panel=upload&type=cmr&vehicle=t2");
    assert.equal(list.todo[2].href, "/shipments/s?tab=documents&panel=drive");
    assert.equal(list.todo[4].href, "/shipments/s?tab=documents&doc=d");
    assert.deepEqual(list.todo[4].why, ["Не удалось прочитать: повторите чтение или введите данные"]);
    assert.deepEqual(list.ready.map(group => [group.name, group.items.map(item => item.documentId)]), [["Инвойсы и договоры", ["a"]]]);
    assert.deepEqual(list.later, ["Таможенная декларация"]);
    assert.equal(list.documents, 4);
  });

  it("never offers an action the employee has no right to, and still says what is missing", () => {
    const kit = kitJournal([rule("inv", "Инвойс", 1)], [], [], 3);
    const list = shipmentDocumentList({ ...base, kit, driveNew: 3, canUpload: false, canImport: false });
    assert.deepEqual(list.todo.map(item => [item.title, item.action, item.href]), [["Инвойс", null, null]], "Drive files are a task only for those who may load them");
  });

  it("shows an error of the check at its document, even a confirmed one, with the reason in the row", () => {
    const list = shipmentDocumentList({ ...base, documents: [doc("a"), doc("b")], findings: [finding({ documentId: "b", documentValue: "18 420", cardValue: "18 240" })] });
    assert.deepEqual(list.todo.map(item => [item.documentId, item.mark, item.why]), [["b", "check", ["Вес брутто не сходится · в документе: 18 420 · расчёт: 18 240"]]]);
    assert.deepEqual(list.ready[0].items.map(item => item.documentId), ["a"]);
  });

  it("loses no error: one without a document, or of a document not in the list, gets a row of its own", () => {
    const list = shipmentDocumentList({ ...base, documents: [doc("a")], findings: [
      finding({ key: "1", code: "contract_expired", message: "Срок договора истёк" }), finding({ key: "2", documentId: "gone", documentTitle: "Архивный", message: "Номер не найден" })] });
    assert.deepEqual(list.todo.map(item => [item.mark, item.title, item.action, item.href]), [
      ["need", "Срок договора истёк", "Открыть", "/shipments/s?tab=documents&panel=check"], ["need", "Номер не найден", "Открыть", "/shipments/s?tab=documents&panel=check"]]);
  });

  it("does not say twice that a document is missing, but keeps the check's error when the kit does not ask for it yet", () => {
    const missing = finding({ code: "document_missing", message: "Нет обязательного документа «CMR»", transportNo: 1 });
    const trucks = [{ id: "t1", sequenceNo: 1 }];
    const now = shipmentDocumentList({ ...base, kit: kitJournal([rule("cmr", "CMR", 2, true)], [], trucks, 3), findings: [missing] });
    assert.deepEqual(now.todo.map(item => item.title), ["CMR · машина №1"]);
    const later = shipmentDocumentList({ ...base, kit: kitJournal([rule("cmr", "CMR", 7, true)], [], trucks, 3), findings: [missing] });
    assert.deepEqual(later.todo.map(item => item.title), ["Нет обязательного документа «CMR»"]);
    assert.deepEqual(later.later, ["CMR · машина №1"]);
  });

  it("counts warnings without making them tasks", () => {
    const list = shipmentDocumentList({ ...base, documents: [doc("a")], findings: [finding({ severity: "warning", documentId: "a" }), finding({ severity: "warning" }), finding({ severity: "info", documentId: "a" })] });
    assert.deepEqual([list.todo.length, list.warnings, list.ready[0].items.length], [0, 2, 1]);
    assert.equal(todoTitle(list.todo.length), "Всё готово");
  });

  it("keeps a rejected document in sight and does not ask to check stickers and internal tables", () => {
    const list = shipmentDocumentList({ ...base, documents: [doc("a", { rejected: true, reading: "none" }), doc("b", { reading: "none", typeName: "Макет стикера", category: "marking" })] });
    assert.equal(list.todo.length, 0);
    assert.match(list.ready[0].items[0].line, /отклонён/);
    assert.equal(list.ready[1].name, "Прочее");
  });

  it("reads the state of a document as before: no stickers, no internal tables, and a replaced file is not forgotten", () => {
    const pdf = "application/pdf", sheet = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const state = (status: string, kind = "invoice", current = true, code = "invoice", mime = pdf) => readingState({ status, kind, current }, code, mime);
    assert.deepEqual(["pending", "extracted", "needs_review", "failed", "confirmed", "superseded"].map(status => state(status)), ["pending", "review", "review", "failed", "confirmed", "none"]);
    assert.equal(state("failed", "other", true, "other", sheet), "none", "an internal table is not an unread document");
    assert.equal(state("extracted", "other", true, "sticker_layout"), "none");
    assert.equal(readingState(undefined, "invoice", pdf), "none");
    assert.equal(state("confirmed", "invoice", false), "stale");
    const list = shipmentDocumentList({ ...base, documents: [doc("a", { reading: "stale" })] });
    assert.deepEqual(list.todo.map(item => [item.why, item.waits]), [[["Файл заменён, новый ещё не прочитан"], true]]);
  });

  it("tells the vehicle, number, date and term in one short line, and finds a document by any of them", () => {
    const [group] = shipmentDocumentList({ ...base, documents: [doc("a", { number: "2611-07", date: "2026-11-26", validUntil: "2026-12-30", vehicles: [2, 1], notes: ["Папка Drive: Рейс 1"] })] }).ready;
    assert.equal(group.items[0].line, "Машина №1, №2 · № 2611-07 · от 26.11.2026 · срок до 30.12.2026, осталось 8 дн.");
    for (const word of ["инвойс", "2611", "файл a", "рейс 1", "26.11.2026"]) assert.ok(group.items[0].search.toLowerCase().includes(word), word);
  });

  it("opens the next document that waits for a check, errors last checked included, and stops at the end", () => {
    const list = shipmentDocumentList({ ...base, documents: [doc("a", { reading: "review" }), doc("b", { reading: "review", typeName: "CMR" }), doc("c")], findings: [] });
    const order = list.todo.map(item => item.documentId);
    assert.equal(nextToCheck(list, order[0]!), order[1]);
    assert.equal(nextToCheck(list, order[1]!), order[0]);
    assert.equal(nextToCheck(list, "c"), order[0]);
    const one = shipmentDocumentList({ ...base, documents: [doc("a", { reading: "review" })] });
    assert.equal(nextToCheck(one, "a"), null);
  });

  it("groups the documents by what they are and words the number of things to do", () => {
    assert.deepEqual(["commercial", "contract", "shipping", "customs", "quality", "marking", "returns", "other", "?"].map(documentGroup),
      ["Инвойсы и договоры", "Инвойсы и договоры", "Перевозка", "Таможня", "Качество", "Прочее", "Прочее", "Прочее", "Прочее"]);
    assert.deepEqual([1, 2, 5, 11, 21].map(todoTitle), ["Осталось 1 дело", "Осталось 2 дела", "Осталось 5 дел", "Осталось 11 дел", "Осталось 21 дело"]);
  });
});

describe("documents of other records", () => {
  it("asks only for a document whose term is over or about to be", () => {
    const list = objectDocumentList([doc("a", { validUntil: "2026-12-01" }), doc("b", { validUntil: "2026-12-30" }), doc("c", { validUntil: "2027-12-30" }), doc("d", { reading: "none" })],
      { today: "2026-12-22", href: id => `?doc=${id}` });
    assert.deepEqual(list.todo.map(item => [item.documentId, item.mark, item.action, item.href]), [["a", "need", "Обновить", "?doc=a"], ["b", "check", "Открыть", "?doc=b"]]);
    assert.deepEqual(list.todo.map(item => item.why), [["Срок действия истёк 01.12.2026"], ["Срок действия истекает 30.12.2026, осталось 8 дн."]]);
    assert.ok(list.todo.every(item => !/срок/.test(item.line)), "the term is said once");
    assert.deepEqual(list.ready.flatMap(group => group.items.map(item => item.documentId)), ["c", "d"]);
  });
});
