"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { calendarDaysBetween } from "@/lib/dates/business-day";
import { currencyName, rateScale, rateText, type Rate } from "@/lib/finance/rates";
import { dayLong } from "@/lib/ui/format";

const HEIGHT = 210, LEFT = 8, TOP = 14, BOTTOM = 26;
const shortDay = (day: string) => `${day.slice(8)}.${day.slice(5, 7)}`;

/** The line of one currency over its days: a day under the pointer, or by the arrow keys. The same numbers are in the
 *  table beside it. Days without a rate are not drawn, the line goes over them. */
export function RateChart({ series, today }: { series: readonly Rate[]; today: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(440), [chosen, setChosen] = useState<number | null>(null);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const watch = new ResizeObserver(() => setWidth(Math.max(220, element.clientWidth)));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  const values = series.map(rate => rate.rate), scale = rateScale(values), end = series.length - 1;
  const label = (value: number) => value.toLocaleString("ru-RU", { minimumFractionDigits: scale.digits, maximumFractionDigits: scale.digits });
  const right = 14 + 8 * Math.max(...scale.marks.map(mark => label(mark).length));
  const first = series[0].day, days = calendarDaysBetween(first, series[end].day);
  const x = (index: number) => LEFT + calendarDaysBetween(first, series[index].day) / days * (width - LEFT - right);
  const y = (value: number) => TOP + (scale.to - value) / (scale.to - scale.from) * (HEIGHT - TOP - BOTTOM);
  const line = values.map((value, index) => `${x(index).toFixed(1)} ${y(value).toFixed(1)}`).join("L"), floor = HEIGHT - BOTTOM;
  const under = [0, ...(end >= 6 ? [Math.round(end / 3), Math.round(end * 2 / 3)] : [])];
  const at = chosen === null ? null : Math.min(chosen, end), shown = at ?? end;
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const from = event.clientX - event.currentTarget.getBoundingClientRect().left;
    let near = 0;
    for (let index = 1; index <= end; index++) if (Math.abs(x(index) - from) < Math.abs(x(near) - from)) near = index;
    setChosen(near);
  };
  const step = (event: KeyboardEvent) => {
    const go = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!go) return;
    event.preventDefault();
    setChosen(Math.max(0, Math.min(end, shown + go)));
  };
  return <div className="rate-chart" ref={box} tabIndex={0} role="img" onPointerMove={point} onPointerDown={point} onPointerLeave={() => setChosen(null)} onBlur={() => setChosen(null)} onKeyDown={step}
    aria-label={`${currencyName(series[end].code)} к тенге с ${dayLong(first, today)} по ${dayLong(series[end].day, today)}: от ${rateText(Math.min(...values))} до ${rateText(Math.max(...values))}, сейчас ${rateText(values[end])}`}>
    <svg width={width} height={HEIGHT} aria-hidden="true">
      {scale.marks.map(mark => <g key={mark}><path className="rate-grid" d={`M${LEFT} ${y(mark)}H${width - right}`}/><text x={width - right + 10} y={y(mark) + 4}>{label(mark)}</text></g>)}
      {under.map((index, place) => <text key={index} x={x(index)} y={HEIGHT - 6} textAnchor={place ? "middle" : "start"}>{shortDay(series[index].day)}</text>)}
      <text x={x(end)} y={HEIGHT - 6} textAnchor="end">{series[end].day === today ? "сегодня" : shortDay(series[end].day)}</text>
      <path className="rate-area" d={`M${line}L${x(end)} ${floor}L${x(0)} ${floor}Z`}/><path className="rate-line" d={`M${line}`}/>
      {at !== null && <path className="rate-cross" d={`M${x(at)} ${TOP}V${floor}`}/>}
      <circle className="rate-dot" cx={x(shown)} cy={y(values[shown])} r="5"/>
    </svg>
    {at !== null && <div className="rate-tip" style={x(at) > width / 2 ? { right: width - x(at) + 12 } : { left: x(at) + 12 }}><b>{rateText(values[at])} ₸</b><span>{dayLong(series[at].day, today)}</span></div>}
  </div>;
}
