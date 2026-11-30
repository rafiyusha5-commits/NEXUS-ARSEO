"use client";

import { useMemo, useState } from "react";
import { ExecutiveTiles } from "./executive-dashboard";
import { FoldControls } from "./fold-controls";
import { tileAttention, tileTitle, type DashboardTile } from "@/lib/dashboard/executive";
import { arrangeTiles, layoutCookie, moveTile, parseLayout, toggleTile, DEFAULT_LAYOUT, type DashboardLayout } from "@/lib/dashboard/layout";
import { parseFolds } from "@/lib/ui/folds";

// The tiles of the executive dashboard with "Настроить плитки" (design step 3): show or hide a tile, move it up or down.
// The choice applies at once and is remembered on this device (src/lib/dashboard/layout.ts); the page arrives already
// arranged, read from the same cookie by the server. A hidden tile is still loaded: what needs attention in it stays
// in «Требует внимания», marked as hidden — the important is never hidden away.
export function DashboardBoard({ tiles, layout: initial, folds }: { tiles: DashboardTile[]; layout: string; folds: string }) {
  const [layout, setLayout] = useState<DashboardLayout>(() => parseLayout(initial));
  const [editing, setEditing] = useState(false);
  const foldState = useMemo(() => parseFolds(folds), [folds]);
  const { shown, hidden } = arrangeTiles(tiles, layout);
  const present = tiles.map(tile => tile.tile);
  const listed = layout.order.filter(key => present.includes(key));
  const notes = [...shown, ...hidden].sort((a, b) => layout.order.indexOf(a.tile) - layout.order.indexOf(b.tile))
    .flatMap(tile => { const note = tileAttention(tile); return note ? [{ note, hidden: layout.hidden.includes(tile.tile), key: tile.tile }] : []; });
  function apply(next: DashboardLayout) {
    setLayout(next);
    document.cookie = layoutCookie(next, window.location.protocol === "https:");
  }

  return <>
    <div className="dashboard-toolbar">
      <button type="button" className="ghost" aria-expanded={editing} aria-controls="dashboard-settings" onClick={() => setEditing(open => !open)}>
        {editing ? "Готово" : "Настроить плитки"}</button>
      {shown.length > 0 && <FoldControls openLabel="Развернуть подробности" closeLabel="Свернуть подробности"/>}
    </div>
    {editing && <section className="panel dashboard-settings" id="dashboard-settings" aria-labelledby="dashboard-settings-title">
      <div className="dashboard-settings-head"><h2 id="dashboard-settings-title">Плитки на этом устройстве</h2>
        <button type="button" className="text-button" onClick={() => apply(DEFAULT_LAYOUT)}>Как было</button></div>
      <p className="form-help">Снимите отметку, чтобы скрыть плитку; стрелками поменяйте порядок. Что требует внимания в скрытой плитке, остаётся в строке «Требует внимания».</p>
      <ol className="dashboard-settings-list">{listed.map((key, index) => <li key={key}>
        <label><input type="checkbox" checked={!layout.hidden.includes(key)} onChange={() => apply(toggleTile(layout, key))}/>{tileTitle[key]}</label>
        <span className="dashboard-settings-move">
          <button type="button" className="ghost" aria-label={`Выше: ${tileTitle[key]}`} disabled={index === 0} onClick={() => apply(moveTile(layout, key, -1, present))}>↑</button>
          <button type="button" className="ghost" aria-label={`Ниже: ${tileTitle[key]}`} disabled={index === listed.length - 1} onClick={() => apply(moveTile(layout, key, 1, present))}>↓</button>
        </span></li>)}</ol>
    </section>}
    {notes.length > 0 && <p className="executive-attention"><strong>Требует внимания:</strong> {notes.map(item => <span key={item.key} className={item.hidden ? "executive-attention-hidden" : undefined}>
      {item.note}{item.hidden ? " · плитка скрыта" : ""}</span>)}</p>}
    <ExecutiveTiles tiles={shown} folds={foldState}/>
    {hidden.length > 0 && <p className="form-help dashboard-hidden">Скрыто на этом устройстве: {hidden.map(tile => tileTitle[tile.tile]).join(", ")}.
      {" "}<button type="button" className="text-button" onClick={() => setEditing(true)}>Показать</button></p>}
    {shown.length === 0 && tiles.length > 0 && <p className="empty-state">Все плитки скрыты на этом устройстве. Откройте «Настроить плитки», чтобы показать нужные.</p>}
  </>;
}
