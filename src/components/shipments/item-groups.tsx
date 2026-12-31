import type { ReactNode } from "react";

// The positions of a shipment under their truck and order (owner decision of 31.12.2026): a press on the truck folds it
// whole, on the order only its goods. The head is a line of the same table, so its totals stand in the columns of the
// quantity and the sum and stay visible while folded. What a person opens is remembered on the device
// (src/lib/ui/folds.ts, FoldControls on the page).
export const itemFoldId = (place: string) => `shipment.items.${place}`;

type Head = { open: boolean; defaultOpen: boolean; place: string; note: string; quantity: string; unit: string; sum?: string | null; children: ReactNode };

function Totals({ quantity, unit, sum }: Pick<Head, "quantity" | "unit" | "sum">) {
  return <><span className="num" data-label="Кол-во">{quantity}</span><span data-label="Ед.">{unit}</span>
    {sum !== undefined && <><span className="item-group-blank"/><span className="num" data-label="Сумма">{sum ?? "—"}</span></>}<span className="item-group-blank"/></>;
}

/** `sum`: undefined — the person does not see purchase prices, there is no such column; null — no line has a price. */
export function ItemTruck({ open, defaultOpen, place, title, plate, note, children, ...totals }: Head & { title: string; plate?: string | null }) {
  return <details className={`item-truck${place === "truck-none" ? " item-truck-none" : ""}`} data-fold={itemFoldId(place)} data-fold-default={defaultOpen ? "1" : "0"} open={open}>
    <summary className="item-row item-truck-head"><span className="item-fold-mark" aria-hidden="true"/>
      <span className="item-name"><h3>{title}{plate && <span className="item-truck-plate">{plate}</span>}</h3><small>{note}</small></span><Totals {...totals}/></summary>
    {children}
  </details>;
}

export function ItemOrder({ open, defaultOpen, place, code, tone, note, children, ...totals }: Head & { code: string | null; tone: number }) {
  return <details className="item-order" data-tone={tone} data-fold={itemFoldId(place)} data-fold-default={defaultOpen ? "1" : "0"} open={open}>
    <summary className="item-row item-order-head"><span className="item-fold-mark" aria-hidden="true"/>
      <span className="item-name item-order-name"><h4 className="item-order-code">{code ?? "Без заказа"}</h4><small>{note}</small></span><Totals {...totals}/></summary>
    {children}
  </details>;
}
