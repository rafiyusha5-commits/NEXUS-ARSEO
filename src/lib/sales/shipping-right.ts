// Who is offered the shipment of a customer order (202612220100): sales.fulfill together with inventory.move.
// sales.manage still counts here so that the button does not vanish between the release of the application and the
// migration; the database decides either way (fulfill_customer_order).
export const shippingPermissions = ["sales.fulfill", "sales.manage", "inventory.move"] as const;

export function canShipOrder(has: (code: (typeof shippingPermissions)[number]) => boolean) {
  return has("inventory.move") && (has("sales.fulfill") || has("sales.manage"));
}
