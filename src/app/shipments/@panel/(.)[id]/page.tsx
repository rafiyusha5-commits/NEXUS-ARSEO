import { cookies, headers } from "next/headers";
import { OpenFullPage, ShipmentSidePanel } from "@/components/shipments/shipment-side-panel";
import { PANEL_COOKIE, opensInPanel } from "@/lib/shipments/side-panel";
import { ShipmentView, type ShipmentPageProps } from "../../[id]/shipment-view";

// A shipment opened from the list of shipments: its card in a panel on the right over the list (owner decision of
// 05.12.2026). Next brings every client-side move to /shipments/<segment> from a page under /shipments here; whatever
// did not come from the list or from inside the open panel, or is not a shipment, loads the full page instead
// (src/lib/shipments/side-panel.ts, opensInPanel).
export default async function ShipmentPanelPage(props: ShipmentPageProps) {
  const { id } = await props.params;
  const from = (await headers()).get("next-url"), panel = (await cookies()).get(PANEL_COOKIE)?.value ?? null;
  if (!opensInPanel(id, from, panel)) return <OpenFullPage />;
  return <ShipmentSidePanel><ShipmentView {...props} embedded /></ShipmentSidePanel>;
}
