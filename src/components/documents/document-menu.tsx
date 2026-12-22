"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

// «+ Добавить» and «⋯» of a list of documents: a few links and small forms behind one button. A link closes the menu;
// a form stays until its answer comes, so its button can say what is going on. Hidden, never removed: a form that
// leaves the page while it is being sent would be lost.
export function DocumentMenu({ label, name, className, children }: { label: ReactNode; name?: string; className: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // The panel under the menu listens to Esc too: one press closes one thing.
      event.preventDefault(); event.stopPropagation();
      setOpen(false); button.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", onKey, true); };
  }, [open]);
  return <div className="todo-menu" ref={root}>
    <button type="button" ref={button} className={className} aria-expanded={open} aria-controls={id} aria-label={name} title={name} onClick={() => setOpen(value => !value)}>{label}</button>
    <div className="todo-pop" id={id} hidden={!open} onClick={event => { if (event.target instanceof Element && event.target.closest("a")) setOpen(false); }}>{children}</div>
  </div>;
}
