"use client";

import { useState, type ReactNode } from "react";
import { calendarDaysBetween } from "@/lib/dates/business-day";
import { currencyName, describeRates, latestRate, rateDays, rateText, ratesOfPeriod, recalculate, typedSum, type Rate } from "@/lib/finance/rates";
import { currencySign, dayLong, dayText } from "@/lib/ui/format";
import { RateChart } from "./rate-chart";
import { RateChange } from "./rates-bar";

const PERIODS = [[30, "30 дней"], [60, "2 месяца"]] as const;
const FIRST_DAYS = 8, MORE_DAYS = 14;
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("ru-RU", { weekday: "short", timeZone: "UTC" });
const money = (sum: number, code: string) => `${sum.toLocaleString("ru-RU", { minimumFractionDigits: Number.isInteger(sum) ? 0 : 2, maximumFractionDigits: 2 })}\u00a0${currencySign(code)}`;

/** The rates over the expenses: a currency, its line and a sentence about it, a sum on a date, the days one under
 *  another. `children` — entering rates, for those who may. */
export function RatesPanel({ rates, codes, today, start, day, since, children }: {
  rates: readonly Rate[]; codes: readonly string[]; today: string; /** The currency and the day it opens on. */ start: string; day: string; /** Earlier rates were not read. */ since: string; children?: ReactNode;
}) {
  const [code, setCode] = useState(start), [period, setPeriod] = useState<number>(PERIODS[0][0]), [count, setCount] = useState(FIRST_DAYS);
  const series = ratesOfPeriod(rates, code, period, today), days = rateDays(rates), sentence = describeRates(series);
  return <div className="rates">
    <div className="rate-tiles" role="group" aria-label="Валюта">{codes.map(item => { const latest = latestRate(rates, item); return <button type="button" className="rate-tile" key={item} aria-pressed={item === code} onClick={() => setCode(item)}>
      <span>1 {currencySign(item)}{currencyName(item) !== item && ` · ${currencyName(item)}`}</span>
      {latest ? <><b>{rateText(latest.rate)} ₸</b><span>{latest.change ? <><RateChange change={latest.change}/>{latest.change.by !== 0 && (calendarDaysBetween(latest.change.since, latest.day) === 1 ? " за день" : ` с ${dayText(latest.change.since)}`)}</> : `за ${dayText(latest.day)}`}</span></> : <b>нет курса</b>}
      <Spark series={ratesOfPeriod(rates, item, PERIODS[0][0], today)}/>
    </button>; })}</div>
    <div className="doc-two">
      <div className="doc-side">
        <div className="rate-head"><h3>{currencyName(code)} к тенге</h3><div className="rate-seg" role="group" aria-label="Период">{PERIODS.map(([length, name]) => <button type="button" key={length} aria-pressed={period === length} onClick={() => setPeriod(length)}>{name}</button>)}</div></div>
        {series.length > 1 ? <RateChart key={`${code}-${period}`} series={series} today={today}/> : <p className="form-help">Для графика нужны курсы хотя бы за два дня.</p>}
        {sentence && <p className="rate-says">{sentence}</p>}
        <Recalculation key={code} rates={rates} codes={codes} start={code} day={day} since={since} today={today}/>
      </div>
      <div className="doc-side">
        <h3>По дням</h3>
        {days.length ? <table className="rate-days"><thead><tr><th scope="col">День</th>{codes.map(item => <th scope="col" key={item}>{currencyName(item)}</th>)}</tr></thead>
          <tbody>{days.slice(0, count).map(item => <tr key={item.day} className={item.day === today ? "rate-today" : undefined}><th scope="row">{item.day === today ? "Сегодня" : dayLong(item.day, today)} <small>{weekday(item.day)}</small></th>
            {codes.map(name => <td key={name}>{item.official[name] ? rateText(item.official[name]) : "—"}{item.bank[name] && <small>банк {rateText(item.bank[name])}</small>}</td>)}</tr>)}</tbody></table> : <p className="form-help">Курсов пока нет.</p>}
        {days.length > FIRST_DAYS && <button type="button" className="text-button" onClick={() => setCount(now => now >= days.length ? FIRST_DAYS : now + MORE_DAYS)}>{count >= days.length ? "Свернуть" : "Показать ещё"}</button>}
        {children}
      </div>
    </div>
  </div>;
}

/** The month of a currency at a glance; the numbers are in the line below and in the days. */
function Spark({ series }: { series: readonly Rate[] }) {
  if (series.length < 2) return null;
  const values = series.map(rate => rate.rate), low = Math.min(...values), high = Math.max(...values), days = calendarDaysBetween(series[0].day, series[series.length - 1].day);
  const points = series.map(rate => `${(calendarDaysBetween(series[0].day, rate.day) / days * 112 + 2).toFixed(1)} ${(high === low ? 17 : 30 - (rate.rate - low) / (high - low) * 26).toFixed(1)}`);
  const [x, y] = points[points.length - 1].split(" ");
  return <svg className="rate-spark" viewBox="0 0 120 34" aria-hidden="true"><path className="rate-line" d={`M${points.join("L")}`}/><circle className="rate-dot" cx={x} cy={y} r="4"/></svg>;
}

function Recalculation({ rates, codes, start, day, since, today }: { rates: readonly Rate[]; codes: readonly string[]; start: string; day: string; since: string; today: string }) {
  const [text, setText] = useState("10 000"), [way, setWay] = useState(`${start}>KZT`), [date, setDate] = useState(day);
  const [from, to] = way.split(">"), code = from === "KZT" ? to : from, sum = typedSum(text), answer = sum !== null && date >= since ? recalculate(rates, sum, code, to === "KZT", date) : null;
  return <section className="rate-count" aria-label="Пересчёт суммы"><h3>Пересчитать на дату</h3>
    <div><label>Сумма<input inputMode="decimal" autoComplete="off" value={text} onChange={event => setText(event.target.value)}/></label>
      <label>Валюта<select value={way} onChange={event => setWay(event.target.value)}>{codes.flatMap(item => [[item, "KZT"], ["KZT", item]]).map(([a, b]) => <option key={`${a}>${b}`} value={`${a}>${b}`}>{currencySign(a)} → {currencySign(b)}</option>)}</select></label>
      <label>На дату<input type="date" value={date} min={since} max={today} onChange={event => setDate(event.target.value)}/></label></div>
    <p role="status">{sum === null ? "Введите сумму." : !date ? "Выберите дату." : date < since ? `Здесь курсы с ${dayText(since)}.` : !answer ? `Курса на ${dayText(date)} в Nexus нет: загрузите курсы за эти дни.`
      : <><b>{money(answer.sum, to)}</b>По курсу {answer.rate.bank ? "банка" : "Нацбанка"} {rateText(answer.rate.rate)}{answer.rate.day === date ? "" : ` за ${dayText(answer.rate.day)}: ближайший не позже этой даты`}.{to === "KZT" && " Этот же курс Nexus возьмёт для расхода с такой датой."}</>}</p>
  </section>;
}
