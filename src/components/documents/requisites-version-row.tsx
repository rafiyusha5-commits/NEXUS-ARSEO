"use client";

import { useState, type ReactNode } from "react";

// The current version of a document with a ✎ that opens the requisites form right under it (owner request 21.12.2026:
// no separate always-open «Изменить данные документа» block, «чтобы не нагромождать экран лишними полями»). Closed by
// default; the page remounts it (key) after a save, so a saved form closes and a refused one opens again.
export function RequisitesVersionRow({ cells, actions, form, defaultOpen }: { cells: ReactNode; actions: ReactNode; form: ReactNode; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return <>
    <div className="doc-version-row is-current">
      {cells}
      <div className="doc-version-actions">
        {actions}
        <button type="button" className={`doc-requisites-toggle${open ? " is-open" : ""}`} aria-expanded={open} aria-controls="doc-requisites"
          title={open ? "Закрыть данные документа" : "Изменить данные документа"} onClick={() => setOpen(value => !value)}>
          <span aria-hidden="true">✎</span><span className="sr-only">{open ? "Закрыть данные документа" : "Изменить данные документа"}</span>
        </button>
      </div>
    </div>
    {open && <div className="doc-requisites" id="doc-requisites">{form}</div>}
  </>;
}
