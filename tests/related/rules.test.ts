import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { groupSaleSources, groupShipmentSales, paymentBalance, quantityText, saleDate, type SaleSourceLine, type ShipmentReservation } from "../../src/lib/related/rules.ts";

// Synthetic data only (the repository is public).
const line = (over: Partial<SaleSourceLine>): SaleSourceLine => ({
  reservationId: "r1", status: "active", quantity: 10, uom: "piece", product: "SKU-1 · Товар",
  batch: { id: "b1", number: "B-1", expiry: "2027-01-01" }, shipment: { id: "s1", number: "SH-2", supplier: "Поставщик" }, ...over,
});

describe("quantityText", () => {
  it("sums each unit on its own and does not convert", () => {
    assert.equal(quantityText([{ quantity: 1000, uom: "piece" }, { quantity: 500, uom: "piece" }, { quantity: 5, uom: "box" }]), "1\u00a0500 шт. + 5 кор.");
  });
  it("shows a dash when there is nothing", () => assert.equal(quantityText([]), "—"));
});

describe("groupSaleSources", () => {
  it("groups by shipment, sorts by number and puts the goods without a shipment last", () => {
    const groups = groupSaleSources([
      line({ reservationId: "r1", shipment: { id: "s2", number: "SH-9", supplier: null } }),
      line({ reservationId: "r2", shipment: null }),
      line({ reservationId: "r3" }),
      line({ reservationId: "r4", status: "fulfilled" }),
    ]);
    assert.deepEqual(groups.map(group => group.shipment?.number ?? null), ["SH-2", "SH-9", null]);
    assert.deepEqual(groups[0].lines.map(row => row.reservationId), ["r3", "r4"]);
  });
  it("leaves out released and replaced reservations", () => {
    assert.deepEqual(groupSaleSources([line({ status: "released" }), line({ status: "cancelled" })]), []);
  });
});

describe("paymentBalance", () => {
  it("subtracts the payments in the order currency and counts the others", () => {
    assert.deepEqual(paymentBalance(1000, "KZT", [
      { id: "p1", amount: 300, currency: "KZT" }, { id: "p2", amount: 200.555, currency: null }, { id: "p3", amount: 50, currency: "USD" },
    ]), { paid: 500.555, left: 499.45, otherCurrency: 1 });
  });
  it("never shows a negative balance on an overpayment", () => {
    assert.equal(paymentBalance(100, "KZT", [{ id: "p1", amount: 150, currency: "KZT" }]).left, 0);
  });
});

describe("groupShipmentSales", () => {
  const reservation = (over: Partial<ShipmentReservation>): ShipmentReservation => ({
    status: "fulfilled", quantity: 10, uom: "piece", batchId: "b1",
    sale: { id: "o1", number: "SO-1", status: "shipped", customer: "Клиент А", date: "2026-11-01" }, ...over,
  });
  it("makes one row per order and counts batches, hidden orders and customers", () => {
    const result = groupShipmentSales([
      reservation({}), reservation({ batchId: "b2", quantity: 5 }),
      reservation({ status: "active", sale: { id: "o2", number: "SO-2", status: "reserved", customer: "Клиент Б", date: "2026-12-01" } }),
      reservation({ sale: { id: "o3", number: "SO-3", status: "shipped", customer: "Клиент А", date: "2026-11-20" } }),
      reservation({ sale: null }), reservation({ status: "released" }),
    ]);
    assert.deepEqual(result.rows.map(row => row.sale.number), ["SO-3", "SO-1", "SO-2"]);
    assert.equal(result.rows[1].batches, 2);
    assert.equal(quantityText(result.rows[1].quantities), "15 шт.");
    assert.equal(result.rows[2].shipped, false);
    assert.equal(result.hidden, 1);
    assert.equal(result.customers, 2);
  });
});

describe("saleDate", () => {
  it("prefers the historical date, then the Almaty day of shipping, then the plan", () => {
    assert.equal(saleDate({ historical_shipment_date: "2026-11-09", shipped_at: "2026-12-08T10:00:00Z" }), "2026-11-09");
    assert.equal(saleDate({ shipped_at: "2026-12-08T20:30:00Z", planned_shipment_date: "2026-12-01" }), "2026-12-09");
    assert.equal(saleDate({ planned_shipment_date: "2026-12-01" }), "2026-12-01");
    assert.equal(saleDate({}), null);
  });
});
