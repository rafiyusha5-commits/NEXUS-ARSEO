// The server actions of a shipment's trucks in a browser test: `window.act` (tests/ui/folds.browser.tsx) stands for the
// database and the answer.
declare global { interface Window { act: (name: string, data: FormData) => Promise<void> } }
const action = (name: string) => (data: FormData) => window.act(name, data);
export const addShipmentTransport = action("add"), updateShipmentTransport = action("update"), removeShipmentTransport = action("remove"),
  changeShipmentTransportStatus = action("status"), updateTransportPalletWeight = action("weight");
