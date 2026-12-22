import type { ReactNode } from "react";
import { Fold } from "@/components/fold";

// The «Документы» tab of a shipment (owner request 16.12.2026: «компактнее, без длинной портянки»): every block folds
// into one line with its summary, and one block is open at a time. The page decides which one is open (a notice of
// the block, else the block this device kept open). Without `fold` — on other pages — the block is shown as before.
export const SHIPMENT_DOCUMENTS_GROUP = "shipdocs";
/** `defaultOpen`: the block open when this device chose nothing — the documents table (owner 17.12.2026). */
export type TabFoldState = { open: boolean; defaultOpen?: boolean } | undefined;

export function TabFold({ fold, id, title, summary, alert, children }: {
  fold: TabFoldState; id: string; title: ReactNode; summary?: ReactNode; alert?: ReactNode; children: ReactNode;
}) {
  if (!fold) return <>{children}</>;
  return <Fold id={id} group={SHIPMENT_DOCUMENTS_GROUP} className="fold-flat fold-tab" defaultOpen={fold.defaultOpen ?? false} open={fold.open} title={title} summary={summary} alert={alert}>{children}</Fold>;
}
