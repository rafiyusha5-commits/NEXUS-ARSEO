import React from "react";
import { createRoot } from "react-dom/client";
import { AssistantDock } from "../../src/components/assistant/assistant-dock";

// The assistant on every page (owner decision of 05.12.2026): the real panel over the markup of a Nexus page. The
// server's answers are synthetic (scripts/test-assistant-dock-ui.mjs answers /api/assistant/status and /api/assistant).
function Page() {
  return <>
    <main className="app-shell"><aside className="sidebar"><p className="eyebrow">Nexus</p></aside><section className="workspace admin-workspace">
      <header className="topbar"><div><p className="eyebrow">Поставка · import</p><h1>IMP-2026-0041</h1></div></header>
      {Array.from({ length: 6 }, (_, index) => <section className="panel admin-section" key={index}><h2>Блок {index + 1}</h2><p className="form-help">Содержимое страницы.</p><button type="button" className="ghost">Кнопка страницы {index + 1}</button></section>)}
      <section className="panel admin-section"><div style={{ display: "flex", justifyContent: "flex-end" }}><button className="primary">Последняя кнопка</button></div></section>
      <pre id="calls"></pre>
    </section></main>
    <AssistantDock />
  </>;
}
createRoot(document.getElementById("root")!).render(<Page/>);
