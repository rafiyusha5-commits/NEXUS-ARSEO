import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { linesByTruckAndOrder, shipmentOrderCodes, workbookOrderCode, workbookTransport, trucksOfLines } from "../../src/lib/shipments/order-codes.ts";
import { validFoldId } from "../../src/lib/ui/folds.ts";

// Several orders in one shipment (variant 1А). Synthetic codes and names only.
describe("shipmentOrderCodes", () => {
  it("reads the parts of the project code", () => {
    assert.deepEqual(shipmentOrderCodes("AB-50, Cd-12; Cd-13 ,  EF-06"), ["AB-50", "Cd-12", "Cd-13", "EF-06"]);
    assert.deepEqual(shipmentOrderCodes("AB-50, AB-50,"), ["AB-50"]);
    assert.deepEqual(shipmentOrderCodes(null), []);
  });
});

describe("workbookOrderCode", () => {
  const codes = ["AB-50", "Cd-12", "Cd-13", "EF-11"];
  it("finds the order of a table by its name", () => {
    assert.equal(workbookOrderCode("Вн расчеты AB-50 Поставщик", codes), "AB-50");
    assert.equal(workbookOrderCode("Копия для расчетов Вн расчеты Cd12-x Поставщик", codes), "Cd-12");
  });
  it("gives none for a table of no order or of several", () => {
    assert.equal(workbookOrderCode("Вн расчеты Поставщик 2027", codes), null);
    assert.equal(workbookOrderCode("Вн расчеты Cd-12, Cd-13", codes), null);
    assert.equal(workbookOrderCode("Вн расчеты AB-500", codes), null);
  });
});

describe("workbookTransport", () => {
  const transports = [{ id: "t1", sequence_no: 1, status: "planned" }, { id: "t2", sequence_no: 2, status: "cancelled" }];
  it("takes the truck from the folder of the table", () => {
    assert.equal(workbookTransport("1 машина ЗАКУП / Вн расчеты AB-50", transports)?.id, "t1");
    assert.equal(workbookTransport("2 машина ЗАКУП / Вн расчеты Cd-12", transports), null, "a cancelled truck is not offered");
    assert.equal(workbookTransport("Вн расчеты AB-50", transports), null);
  });
});

describe("trucksOfLines", () => {
  const codes = ["AB-50", "Cd-12", "EF-11"], transports = [{ id: "t1", sequence_no: 1 }, { id: "t2", sequence_no: 2 }];
  const line = (id: string, shipment_transport_id: string | null, order_code: string | null) => ({ id, shipment_transport_id, order_code });
  const shape = (trucks: ReturnType<typeof trucksOfLines<ReturnType<typeof line>>>) =>
    trucks.map(truck => [truck.place, truck.lines.map(item => item.id).join(""), truck.orders.map(order => [order.place, order.code, order.tone, order.openByDefault])]);

  it("puts the orders of a truck under it; an order has one colour in every truck", () => {
    const trucks = trucksOfLines([line("a", "t2", "Cd-12"), line("b", "t1", "EF-11"), line("c", "t1", "AB-50"), line("d", "t2", "AB-50"), line("e", "t1", "AB-50")], transports, codes);
    assert.deepEqual(shape(trucks), [
      ["truck-1", "ceb", [["truck-1.order-1", "AB-50", 1, false], ["truck-1.order-3", "EF-11", 3, false]]],
      ["truck-2", "da", [["truck-2.order-1", "AB-50", 1, false], ["truck-2.order-2", "Cd-12", 2, false]]],
    ]);
  });
  it("leaves open what is still to be sorted out: no truck or no order", () => {
    const trucks = trucksOfLines([line("a", null, "AB-50"), line("b", "t1", null), line("c", "t1", "AB-50")], transports, codes);
    assert.deepEqual(shape(trucks), [
      ["truck-1", "cb", [["truck-1.order-1", "AB-50", 1, false], ["truck-1.order-none", null, 0, true]]],
      ["truck-none", "a", [["truck-none.order-1", "AB-50", 1, true]]],
    ]);
    assert.equal(trucks[1].transportId, null);
  });
  it("names blocks by their place only, so the remembered folds hold no order code", () => {
    const many = Array.from({ length: 8 }, (_, index) => `ZZ-${index}`);
    const [truck] = trucksOfLines([...many, "old code"].map((code, index) => line(String(index), "t1", code)), transports, many);
    assert.deepEqual(truck.orders.map(order => order.tone), [1, 2, 3, 4, 5, 6, 1, 2, 3], "colours repeat after six");
    for (const order of truck.orders) { assert.ok(validFoldId(`shipment.items.${order.place}`), order.place); assert.doesNotMatch(order.place, /ZZ|old/i); }
    assert.equal(new Set(truck.orders.map(order => order.place)).size, 9);
  });
});

describe("linesByTruckAndOrder", () => {
  it("groups by truck, then by order in the order of the project code; lines without either come last", () => {
    const lines = [
      { id: "a", shipment_transport_id: null, order_code: "AB-50" },
      { id: "b", shipment_transport_id: "t2", order_code: "Cd-12" },
      { id: "c", shipment_transport_id: "t1", order_code: "EF-11" },
      { id: "d", shipment_transport_id: "t1", order_code: "AB-50" },
      { id: "e", shipment_transport_id: "t1", order_code: null },
      { id: "f", shipment_transport_id: "t1", order_code: "AB-50" },
    ];
    const groups = linesByTruckAndOrder(lines, [{ id: "t1", sequence_no: 1 }, { id: "t2", sequence_no: 2 }], ["AB-50", "Cd-12", "EF-11"]);
    assert.deepEqual(groups.map(group => [group.transportId, group.orderCode, group.lines.map(line => line.id).join("")]), [
      ["t1", "AB-50", "df"], ["t1", "EF-11", "c"], ["t1", null, "e"], ["t2", "Cd-12", "b"], [null, "AB-50", "a"],
    ]);
  });
});
