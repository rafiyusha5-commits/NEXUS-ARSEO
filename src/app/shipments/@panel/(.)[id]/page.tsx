import { headers } from "next/headers";
import { OpenFullPage, ShipmentSidePanel } from "@/components/shipments/shipment-side-panel";
import { opensInPanel } from "@/lib/shipments/side-panel";
import { ShipmentView, type ShipmentPageProps } from "../../[id]/shipment-view";

// A shipment opened from the list of shipments: its card in a panel on the right over the list (owner decision of
// 05.12.2026). Next brings every client-side move to /shipments/<segment> from a page under /shipments here; whatever
// did not come from the list, or is not a shipment, loads the full page instead (src/lib/shipments/side-panel.ts).
export default async function ShipmentPanelPage(props: ShipmentPageProps) {
  const { id } = await props.params;
  if (!opensInPanel(id, (await headers()).get("next-url"))) return <OpenFullPage />;
  return <ShipmentSidePanel><ShipmentView {...props} embedded /></ShipmentSidePanel>;
}
