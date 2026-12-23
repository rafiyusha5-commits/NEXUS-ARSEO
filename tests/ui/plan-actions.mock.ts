// The server actions of «План закупок» in a browser test: `window.act` (tests/ui/purchase-plans.browser.tsx) stands for
// the database and the answer.
declare global { interface Window { act: (name: string, data: FormData) => Promise<void> } }
const action = (name: string) => (data: FormData) => window.act(name, data);
export const createPurchasePlan = action("create"), savePurchasePlanLine = action("save"), removePurchasePlanLine = action("remove"), submitPurchasePlan = action("submit"), reviewPurchasePlan = action("review"),
  approvePurchasePlan = action("approve"), archivePurchasePlan = action("archive"), createPurchasePlanVersion = action("version"), createShipmentFromPlan = action("order");
