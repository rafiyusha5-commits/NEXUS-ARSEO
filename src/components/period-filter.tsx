import Link from "next/link";
import { matchPreset, periodPresets } from "@/lib/ui/periods";

// The period of a report (owner decision of 01.12.2026, variant B): quick periods in one click, and one field for a
// period of one's own. Works without a script: the quick periods are links, the field is a form sent by «Показать».
// keep: the other parameters of the report (its tab, its grouping), kept by both.
export function PeriodFilter({ action, from, to, today, keep }: { action: string; from: string; to: string; today: string; keep: Record<string, string> }) {
  const current = matchPreset(from, to, today);
  const href = (range: { from: string; to: string }) => `${action}?${new URLSearchParams({ ...keep, from: range.from, to: range.to })}`;
  return <div className="period-filter">
    <nav className="period-presets" aria-label="Быстрый выбор периода">{periodPresets(today).map(preset =>
      <Link key={preset.key} href={href(preset)} aria-current={current === preset.key ? "page" : undefined}>{preset.label}</Link>)}</nav>
    <form className="period-own" action={action}>
      {Object.entries(keep).map(([name, value]) => <input key={name} type="hidden" name={name} value={value}/>)}
      <div className="period-range" role="group" aria-labelledby="period-own-label">
        <span id="period-own-label">Свой период</span>
        <input type="date" name="from" defaultValue={from} aria-label="Свой период: с" required/>
        <span aria-hidden="true">—</span>
        <input type="date" name="to" defaultValue={to} aria-label="Свой период: по" required/>
      </div>
      <button className="ghost" type="submit">Показать</button>
    </form>
  </div>;
}
