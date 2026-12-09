import Link from "next/link";
import type { ReactNode } from "react";

// Parts of the «Связанные документы» tab (owner decision 09.12.2026): the chain of links at the top and the tables of
// the groups below it. Every link opens the linked document with the employee's own rights.

export type ChainStep = { label: string; value: ReactNode; note?: ReactNode; href?: string; current?: boolean; tone?: "warning" };

export function RelatedChain({ title, help, steps }: { title: string; help: string; steps: ChainStep[] }) {
  return <section className="panel admin-section related-chain-panel">
    <h2>{title}</h2>
    <p className="form-help">{help}</p>
    <ol className="related-chain">
      {steps.map((step, index) => {
        const body = <><small>{step.label}</small><strong>{step.value}</strong>{step.note && <em>{step.note}</em>}</>;
        const className = `related-step${step.current ? " current" : ""}${step.tone ? ` ${step.tone}` : ""}`;
        return <li key={`${step.label}-${index}`}>
          {step.href && !step.current ? <Link className={className} href={step.href}>{body}</Link> : <div className={className} aria-current={step.current ? "page" : undefined}>{body}</div>}
        </li>;
      })}
    </ol>
  </section>;
}

export function RelatedTable({ head, children, empty }: { head: string[]; children: ReactNode; empty?: string }) {
  const rows = Array.isArray(children) ? children.flat().filter(Boolean) : children ? [children] : [];
  if (!rows.length) return <p className="empty-state">{empty ?? "Нет связанных документов."}</p>;
  return <div className="related-table-wrap"><table className="related-table">
    <thead><tr>{head.map(cell => <th key={cell}>{cell}</th>)}</tr></thead>
    <tbody>{rows}</tbody>
  </table></div>;
}

export const relatedDay = (value: string | null | undefined) => value ? value.slice(0, 10).split("-").reverse().join(".") : "—";
export const relatedMoney = (value: number, currency?: string | null) =>
  `${value.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency ? ` ${currency}` : ""}`;
