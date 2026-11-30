import React from "react";
import { createRoot } from "react-dom/client";
import { DashboardBoard } from "../../src/components/dashboard-board";
import { tiles } from "./dashboard-tiles";

function Page() {
  return <main className="workspace executive-workspace" style={{ margin: 0, width: "100%" }}>
    <header className="topbar"><div><p className="eyebrow">Руководителю · ноябрь 2026 г.</p><h1>Дашборд</h1></div></header>
    <DashboardBoard tiles={tiles} layout="" folds=""/>
  </main>;
}
createRoot(document.getElementById("root")!).render(<Page/>);
