"use client";

import type { ReactNode } from "react";

/** The document that is open: every form inside comes back to it (documentActionReturn, documentReturn). Navigation
 *  only — the server actions check everything themselves. */
export function DocumentScope({ shipmentId, documentId, children }: { shipmentId: string; documentId: string; children: ReactNode }) {
  return <div className="doc-open" onSubmitCapture={event => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    for (const [name, value] of [["doc", documentId], ["return_shipment", shipmentId]]) {
      let field = form.querySelector<HTMLInputElement>(`input[name="${name}"]`);
      if (!field) { field = document.createElement("input"); field.type = "hidden"; field.name = name; form.appendChild(field); }
      field.value = value;
    }
  }}>{children}</div>;
}
