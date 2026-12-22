import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { kitJournal, todoCards, typeTag } from "../../src/lib/documents/overview.ts";

const rule = (typeId: string, typeName: string, stageOrder: number | null, mandatory = true, stageName = `Этап ${stageOrder}`) => ({ typeId, typeName, mandatory, stageName, stageOrder });

describe("documents tab overview", () => {
  it("lists the required documents by stage with their state, then the other documents", () => {
    const kit = kitJournal(
      [rule("inv", "Инвойс", 2), rule("pl", "Упаковочный лист", 2), rule("cmr", "CMR", 6), rule("dt", "Таможенная декларация", 8), rule("cert", "Сертификат", 2, false)],
      [{ id: "d1", typeId: "inv", status: "approved" }, { id: "d2", typeId: "pl", status: "uploaded" },
       { id: "d3", typeId: "st", status: "uploaded" }, { id: "d4", typeId: "st", status: "uploaded" }],
      [], 3);
    assert.deepEqual(kit.groups.map(group => group.stage), ["Этап 2", "Этап 6", "Этап 8"]);
    assert.deepEqual(kit.groups[0].lines.map(line => [line.name, line.tone, line.documentIds]),
      [["Инвойс", "ok", ["d1"]], ["Упаковочный лист", "ok", ["d2"]], ["Сертификат", "optional", []]]);
    assert.equal(kit.groups[1].lines[0].tone, "later");
    assert.deepEqual(kit.other, ["d3", "d4"]);
    assert.deepEqual([kit.ready, kit.total, kit.missingNow], [2, 4, []], "a loaded document is ready without approval");
    assert.deepEqual(kit.groups[0].lines.slice(0, 2).map(line => line.state), ["Загружен", "Загружен"]);
  });

  it("says «needed now» for a mandatory document of a stage already reached, also when the only one is rejected", () => {
    const [group] = kitJournal([rule("cmr", "CMR", 4)], [], [], 5).groups;
    assert.deepEqual(group.lines[0], { key: "cmr|", typeId: "cmr", name: "CMR", transportId: null, state: "Нужен сейчас", tone: "now", counted: true, documentIds: [] });
    const rejected = kitJournal([rule("cmr", "CMR", 4)], [{ id: "x", typeId: "cmr", status: "rejected" }], [], 5);
    assert.deepEqual([rejected.groups[0].lines[0].tone, rejected.groups[0].lines[0].documentIds, rejected.missingNow], ["now", ["x"], ["CMR"]]);
  });

  it("asks for a per-vehicle document once per vehicle, like the «Сверка» agent", () => {
    const cmr = { ...rule("cmr", "CMR", 2), perVehicle: true };
    const trucks = [{ id: "t2", sequenceNo: 2 }, { id: "t1", sequenceNo: 1 }];
    const kit = kitJournal([cmr], [{ id: "c1", typeId: "cmr", status: "approved", transportIds: ["t1"] }, { id: "c0", typeId: "cmr", status: "uploaded", onShipment: true }], trucks, 3);
    assert.deepEqual(kit.groups[0].lines.map(line => [line.name, line.tone, line.documentIds]),
      [["CMR · машина №1", "ok", ["c1"]], ["CMR · машина №2", "now", []]]);
    assert.deepEqual(kit.other, ["c0"], "a document of the whole shipment does not answer one of several vehicles");
    const single = kitJournal([cmr], [{ id: "c0", typeId: "cmr", status: "uploaded", onShipment: true }], [{ id: "t1", sequenceNo: 1 }], 3);
    assert.deepEqual(single.groups[0].lines.map(line => [line.name, line.tone]), [["CMR · машина №1", "ok"]]);
    assert.deepEqual(kitJournal([cmr], [], [], 3).groups[0].lines.map(line => line.name), ["CMR"], "without vehicles: one line for the shipment");
  });

  it("shows only the cards with something to do", () => {
    assert.deepEqual(todoCards({ uploadable: 0, toConfirm: 0, unreadable: 0, errors: 0, workbook: false }, "s"), []);
    const cards = todoCards({ uploadable: 7, toConfirm: 3, unreadable: 0, errors: 1, workbook: true }, "s");
    assert.deepEqual(cards.map(card => [card.key, card.count, card.title]), [
      ["errors", 1, "ошибка в документах"], ["upload", 7, "файлов в папке Drive не загружены"],
      ["confirm", 3, "документа ждут сверки"], ["workbook", null, "Сверка с «Вн расчетами»"]]);
    assert.equal(cards[1].href, "/shipments/s?tab=documents#drive-folder");
    assert.equal(cards[2].href, "/shipments/s/reconcile", "documents to check open the reconciliation");
  });

  it("gives every document type a short tag", () => {
    assert.equal(typeTag("Инвойс"), "ИНВ");
    assert.equal(typeTag("Документ водителя"), "ДВ");
    assert.equal(typeTag(""), "ДОК");
  });
});
