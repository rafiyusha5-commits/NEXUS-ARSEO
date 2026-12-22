import type { ReactNode } from "react";

// A block that folds (src/lib/ui/folds.ts). Folded, its header still says what is inside — the summary — and shows a
// warning, if any: a warning is never folded away. The open state comes from the page (the remembered choice of this
// device, else the default); FoldControls on the page remembers what the person changes.
// Blocks of one `group` open one at a time: opening one folds the others (the browser's exclusive <details name>).
export function Fold({ id, open, defaultOpen, eyebrow, title, summary, alert, children, className, group }: {
  id: string; open: boolean; defaultOpen: boolean; eyebrow?: string; title: ReactNode; summary?: ReactNode; alert?: ReactNode;
  children: ReactNode; className?: string; group?: string;
}) {
  return <details className={`panel fold${className ? ` ${className}` : ""}`} data-fold={id} data-fold-default={defaultOpen ? "1" : "0"} open={open} name={group}>
    <summary className="fold-head">
      <span className="fold-title">{eyebrow && <small>{eyebrow}</small>}<strong>{title}</strong></span>
      {summary && <span className="fold-summary">{summary}</span>}
      {alert && <span className="fold-alert">{alert}</span>}
      <span className="fold-chevron" aria-hidden="true">⌄</span>
    </summary>
    <div className="fold-body">{children}</div>
  </details>;
}

export type KeyFigure = { label: string; value: ReactNode; note?: ReactNode; tone?: "warning" | "danger" };

// The key figures of a long card in one bar that stays at the top while the page scrolls (on a computer).
export function KeyFigures({ label, items }: { label: string; items: KeyFigure[] }) {
  return <dl className="keybar" aria-label={label}>
    {items.map(item => <div key={item.label} className={item.tone ? `keybar-${item.tone}` : undefined}>
      <dt>{item.label}</dt><dd><strong>{item.value}</strong>{item.note && <small>{item.note}</small>}</dd>
    </div>)}
  </dl>;
}
