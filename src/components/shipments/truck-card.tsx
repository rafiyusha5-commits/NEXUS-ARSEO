"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { EnteredForm } from "@/components/entered-form";
import { PendingSubmitButton } from "@/components/pending-submit-button";

// A truck of a shipment (owner decision 01.01.2027, variant 1): the same bar that folds the truck on the tab «Товары»,
// under it the groups, and on ✎ the form in their place. The buttons stand over the bar, not inside it: a press on them
// does not fold the truck. What a person opens is remembered on the device (FoldControls of the panel).
export function TruckCard({ foldId, open, defaultOpen, head, name, cancelled, version, edit, menu, children }: {
  foldId: string; open: boolean; defaultOpen: boolean; head: ReactNode; /** «автомобиль №1», for the names of the buttons. */ name: string; cancelled: boolean;
  /** Changes when the truck is saved: the form closes by itself and stays, with what was entered, after a refusal. */ version: string;
  edit?: { action: (form: FormData) => void | Promise<void>; fields: ReactNode }; menu?: ReactNode; children: ReactNode;
}) {
  const block = useRef<HTMLDetailsElement>(null), body = useRef<HTMLDivElement>(null), pen = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const editing = !!edit && opened === version;
  useEffect(() => { if (editing) body.current?.querySelector<HTMLElement>("input:not([type=hidden])")?.focus(); }, [editing]);
  const toggle = () => {
    const folded = !block.current?.open;
    if (block.current) block.current.open = true;
    setOpened(editing && !folded ? null : version);
  };
  return <article className={`truck-card${cancelled ? " truck-card-cancelled" : ""}`}>
    <details ref={block} data-fold={foldId} data-fold-default={defaultOpen ? "1" : "0"} open={open}>
      <summary className="truck-head"><span className="item-fold-mark" aria-hidden="true"/>{head}</summary>
      <div className="truck-body" ref={body}>
        {editing ? <EnteredForm action={edit.action} className="truck-form">{edit.fields}
          <div className="truck-form-buttons"><PendingSubmitButton className="primary compact" pendingText="Сохраняем…">Сохранить</PendingSubmitButton>
            <button type="button" className="ghost compact" onClick={() => { setOpened(null); pen.current?.focus(); }}>Отмена</button></div></EnteredForm> : children}
      </div>
    </details>
    <div className="truck-tools">
      {edit && <button type="button" ref={pen} className="review-pen" aria-pressed={editing} aria-label={`Изменить: ${name}`} title="Изменить данные автомобиля" onClick={toggle}>✎</button>}
      {menu}
    </div>
  </article>;
}
