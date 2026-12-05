import { ShipmentView, type ShipmentPageProps } from "./shipment-view";

// The full page of a shipment: a direct link, a reload, «Открыть полностью» in the panel and every way in except the
// list of shipments, which opens the same card in a panel (../@panel/(.)[id]/page.tsx).
export default function ShipmentPage(props: ShipmentPageProps) {
  return <ShipmentView {...props} />;
}
