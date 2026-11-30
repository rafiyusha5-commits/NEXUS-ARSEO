import React from "react";
import { createRoot } from "react-dom/client";
import { AppSidebar } from "../../src/components/app-sidebar";
import { OperationTabs } from "../../src/components/operation-tabs";
import { Fold, KeyFigures } from "../../src/components/fold";
import { FoldControls } from "../../src/components/fold-controls";
import { ExpiryRegradePanel } from "../../src/components/inventory/expiry-regrade-panel";
import { ExecutiveTiles } from "../../src/components/executive-dashboard";
import { attention } from "../../src/lib/dashboard/executive";
import { otherExpiries, regradeSummary, type BatchRegrades } from "../../src/lib/inventory/expiry-regrade";
import { FOLDS_COOKIE, foldOpen, parseFolds } from "../../src/lib/ui/folds";
import type { AccessProfile } from "../../src/lib/auth/access";
import { tiles } from "./dashboard-tiles";

// Folding blocks (design step 2) on real components, composed as the batch card (src/app/inventory/[id]/page.tsx) and the
// dashboard compose them. The page reads the remembered folds from the cookie here, as the server does there.
declare global { interface Window { submitted: Array<Array<[string, string]>> } }
window.submitted = [];
const record = (data: FormData) => { window.submitted.push([...data.entries()].map(([key, value]) => [key, String(value)])); };
// ?open=all opens every block (the contrast check of scripts/test-theme-ui.mjs measures what is inside).
const params = new URLSearchParams(location.search);
const folds = params.get("open") === "all" ? new Map(["batch.main", "batch.status", "batch.regrades"].map(id => [id, true] as const))
  : parseFolds(document.cookie.split("; ").find(item => item.startsWith(`${FOLDS_COOKIE}=`))?.slice(FOLDS_COOKIE.length + 1));
const profile: AccessProfile = { id: "00000000-0000-4000-8000-000000000001", full_name: "Проверочный пользователь", job_title: null, locale: "ru", is_active: true,
  user_type: "employee", counterparty_id: null, phone: null };

const regrades: BatchRegrades = { can_regrade: true, regrades: [
  { id: "g2", number: "ПСР-000002", status: "posted", quantity: "120", uom: "piece", from_batch_id: "b1", from_expiry: "2027-11-30", to_batch_id: "b2", to_expiry: "2027-05-31",
    new_batch: false, warehouse: "Алматы", location: "A-01-03", reason: "Ещё 12 коробок со сроком 31.05.2027", created_by: "Синтетический кладовщик", created_at: "2026-11-28T15:10:00Z",
    cancelled_at: null, cancel_reason: null, direction: "out" },
  { id: "g1", number: "ПСР-000001", status: "cancelled", quantity: "10", uom: "piece", from_batch_id: "b1", from_expiry: "2027-11-30", to_batch_id: "b2", to_expiry: "2027-05-31",
    new_batch: true, warehouse: "Алматы", location: "A-01-03", reason: "Пересорт по сроку от поставщика", created_by: "Синтетический кладовщик", created_at: "2026-11-28T14:00:00Z",
    cancelled_at: "2026-11-28T14:05:00Z", cancel_reason: "Ошиблись коробкой", direction: "out" }] };
const facts: Array<[string, string]> = [["Товар", "Фундук ядро 13–15"], ["Артикул", "NUT-13"], ["Бренд", "Yilmaz"], ["Категория", "Орехи"], ["Номер партии", "2611-01-07"],
  ["Дата производства", "01.11.2026"], ["Срок годности", "30.11.2027"], ["Получено", "28.11.2026"], ["Себестоимость единицы", "12,5 EUR за шт."]];

function Batch() {
  const expiries = otherExpiries(regrades);
  return <main className="app-shell">
    <AppSidebar active="inventory" roles={[{ id: profile.id, code: "director", name: "Директор" }]} profile={profile}/>
    <section className="workspace admin-workspace">
      <header className="topbar"><div><p className="eyebrow">Карточка партии</p><h1>2611-01-07 · NUT-13</h1></div>
        <div className="topbar-actions"><span className="status batch-available">Доступна</span><a className="ghost button-link" href="#">К остаткам</a></div></header>
      <KeyFigures label="Ключевые цифры партии" items={[
        { label: "В наличии", value: "1 250" }, { label: "Доступно", value: "800" }, { label: "Резерв", value: "450", note: "активных резервов: 2" },
        { label: "Годен до", value: "30.11.2027", note: "365 дн. · ОСГ 70%" }, { label: "Мест", value: "2", note: "A-01-03, R-01" }]}/>
      <p className="fold-notice fold-notice-warning"><strong>Важно.</strong> Номер партии 2611-01-07 есть и со сроком до {expiries.join(", ")} (пересорт по сроку): при отборе сверяйте срок на коробке.</p>
      <OperationTabs ariaLabel="Разделы карточки партии" activeTab="main" defaultTab="main" tools={<FoldControls/>} tabs={[{ id: "main", label: "Основное" },
        { id: "balances", label: "Размещение", badge: 2 }, { id: "movements", label: "Движения", badge: 6 }, { id: "documents", label: "Документы", badge: 3 }]}>
        <>
          <Fold id="batch.main" defaultOpen open={foldOpen(folds, "batch.main", true)} eyebrow="Партия товара" title="Основные данные"
            summary="Фундук ядро 13–15 · Yilmaz · произведена 01.11.2026 · получена 28.11.2026">
            <div className="operation-facts">{facts.map(([key, value]) => <div key={key}><small>{key}</small><strong>{value}</strong></div>)}</div></Fold>
          <Fold id="batch.status" defaultOpen={false} open={foldOpen(folds, "batch.status", false)} eyebrow="Контроль качества" title="Состояние партии"
            summary="Доступна · не менялось">
            <div className="operation-facts"><div><small>Состояние</small><strong>Доступна</strong></div><div><small>Изменено</small><strong>не менялось</strong></div><div><small>Причина</small><strong>—</strong></div></div>
            <h3 className="fold-subtitle">Изменить состояние</h3>
            <form action={record} className="reference-form"><label>Новое состояние<select name="status" defaultValue="blocked"><option value="available">Доступна к отбору</option>
              <option value="blocked">Заблокирована</option></select></label><label className="wide-field">Причина<input name="reason"/></label><button className="primary" type="submit">Сохранить</button></form></Fold>
          <Fold id="batch.regrades" defaultOpen={false} open={foldOpen(folds, "batch.regrades", false)} eyebrow="Срок годности" title="Пересорт по сроку" summary={regradeSummary(regrades)}
            alert={<span className="status warning">есть и другой срок</span>}>
            <ExpiryRegradePanel bare batchId="b1" expiry="2027-11-30" data={regrades} regradeAction={record} cancelAction={record}
              balances={[{ id: "bal1", warehouse: "ALM", location: "A-01-03", uom: "piece", on_hand: 1200, reserved: 400 }, { id: "bal2", warehouse: "ALM", location: "R-01", uom: "piece", on_hand: 50, reserved: 50 }]}/></Fold>
        </>
        <div/><div/><div/>
      </OperationTabs>
    </section>
  </main>;
}

function Dashboard() {
  return <main className="app-shell">
    <AppSidebar active="dashboard" roles={[{ id: profile.id, code: "director", name: "Директор" }]} profile={profile}/>
    <section className="workspace executive-workspace">
      <header className="topbar"><div><p className="eyebrow">Руководителю · ноябрь 2026 г.</p><h1>Дашборд</h1></div>
        <div className="topbar-actions"><FoldControls openLabel="Развернуть подробности" closeLabel="Свернуть подробности"/><a className="ghost button-link" href="#">Сводка дня</a></div></header>
      <p className="executive-attention"><strong>Требует внимания:</strong> {attention(tiles).map(note => <span key={note}>{note}</span>)}</p>
      <ExecutiveTiles tiles={tiles} folds={folds}/>
    </section>
  </main>;
}

const view = params.get("view") ?? "batch";
createRoot(document.getElementById("root")!).render(view === "dashboard" ? <Dashboard/> : <Batch/>);
