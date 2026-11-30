import React from "react";
import { createRoot } from "react-dom/client";
import { ExecutiveTiles } from "../../src/components/executive-dashboard";
import { attention } from "../../src/lib/dashboard/executive";
import { tiles } from "./dashboard-tiles";

function Page() {
  return <main className="workspace executive-workspace" style={{ margin: 0, width: "100%" }}>
    <header className="topbar"><div><p className="eyebrow">Руководителю · ноябрь 2026 г.</p><h1>Дашборд</h1></div></header>
    <p className="executive-attention"><strong>Требует внимания:</strong> {attention(tiles).map(note => <span key={note}>{note}</span>)}</p>
    <ExecutiveTiles tiles={tiles}/>
  </main>;
}
createRoot(document.getElementById("root")!).render(<Page/>);
