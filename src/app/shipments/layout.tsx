import type { ReactNode } from "react";

// The pages under /shipments and, in the @panel slot, a shipment card opened from the list in a panel on the right
// (./@panel/(.)[id]/page.tsx, owner decision of 05.12.2026). The slot is empty everywhere else. The pages stay in
// .shipments-page so that an open panel can take them out of reach of the keyboard.
export default function ShipmentsLayout({ children, panel }: { children: ReactNode; panel: ReactNode }) {
  return <><div className="shipments-page">{children}</div>{panel}</>;
}
