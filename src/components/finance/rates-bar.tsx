import Link from "next/link";
import { latestOfficialDay, latestRate, ratesStopped, rateText, type LatestRate, type Rate } from "@/lib/finance/rates";
import { currencySign, dayLong } from "@/lib/ui/format";

/** How much the rate moved since the one before it: an arrow and a number, no colour — a rise is neither good nor bad. */
export function RateChange({ change }: { change: LatestRate["change"] }) {
  if (!change) return null;
  if (!change.by) return <span className="rate-change">без изменений</span>;
  return <span className="rate-change"><span aria-hidden="true">{change.by > 0 ? "▲" : "▼"}</span><span className="sr-only">{change.by > 0 ? "вырос на" : "снизился на"}</span> {rateText(Math.abs(change.by))}</span>;
}

/** The rates of the day in one row over the expenses (owner decision 23.12.2026: «курсы строкой»); it opens the rates. */
export function RatesBar({ rates, codes, today, href, manage }: { rates: readonly Rate[]; codes: readonly string[]; today: string; href: string; /** May load rates. */ manage: boolean }) {
  const day = latestOfficialDay(rates), old = ratesStopped(day, today);
  return <Link className="rate-bar" href={href} prefetch={false} scroll={false}>
    {codes.map(code => { const latest = latestRate(rates, code); return latest && <span className="rate-one" key={code}><i>1 {currencySign(code)}</i><b>{rateText(latest.rate)} ₸</b><RateChange change={latest.change}/></span>; })}
    <span className={old ? "rate-day warning-text" : "rate-day"}>{!day ? "Курсов Нацбанка пока нет" : old ? `Нацбанк, ${dayLong(day, today)}: с тех пор курсы не загружались` : `Нацбанк, ${dayLong(day, today)}`}</span>
    <span className="rate-go">{old && manage ? "Загрузить курсы" : "Курсы и пересчёт"} <span aria-hidden="true">›</span></span>
  </Link>;
}
