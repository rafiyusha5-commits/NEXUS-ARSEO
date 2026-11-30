import React from "react";
import { createRoot } from "react-dom/client";
import { AppSidebar } from "../../src/components/app-sidebar";
import type { AccessProfile } from "../../src/lib/auth/access";
import { OperationTabs } from "../../src/components/operation-tabs";
import { WorkflowHelp } from "../../src/components/workflow-help";
import MobileLayout from "../../src/app/m/layout";
import { AuthBrandPanel, NexusWordmark } from "../../src/components/brand";

// The palette of 30.11.2026 on real components: every kind of status, message, button, field and table the pages use,
// the side menu with the theme switch, and the phone layout of the warehouse with its switch. Synthetic data.
const statuses: Array<[string, string]> = [
  ["shipment-planning", "Планирование"], ["shipment-in_production", "Производство"], ["shipment-preparing_transport", "Подготовка транспорта"],
  ["shipment-in_transit", "В пути"], ["shipment-customs", "Таможня"], ["shipment-receiving", "Приёмка"], ["shipment-sales", "Продажи"],
  ["shipment-closed", "Закрыта"], ["shipment-on_hold", "Приостановлена"], ["shipment-cancelled", "Отменена"],
  ["transport-planned", "Запланирован"], ["transport-loading", "Погрузка"], ["transport-in_transit", "В пути"], ["transport-at_customs", "На таможне"],
  ["transport-arrived", "Прибыл"], ["transport-unloaded", "Разгружен"], ["transport-cancelled", "Отменён"],
  ["stage-badge-pending", "Ожидает"], ["stage-badge-in_progress", "В работе"], ["stage-badge-completed", "Выполнен"], ["stage-badge-blocked", "Заблокирован"],
  ["stage-badge-skipped", "Пропущен"], ["stage-badge-not_applicable", "Не требуется"],
  ["batch-available", "Доступна"], ["batch-quarantine", "Карантин"], ["batch-blocked", "Заблокирована"], ["batch-depleted", "Израсходована"],
  ["sale-draft", "Черновик"], ["sale-confirmed", "Подтверждён"], ["sale-reserved", "Зарезервирован"], ["sale-shipped", "Отгружен"], ["sale-cancelled", "Отменён"],
  ["operation-draft", "Черновик"], ["operation-posted", "Проведён"], ["operation-cancelled", "Отменён"],
  ["product-draft", "Черновик"], ["product-active", "Активен"], ["product-discontinued", "Снят с продажи"], ["product-archived", "Архив"],
  ["counterparty-active", "Активен"], ["counterparty-on_hold", "Приостановлен"], ["counterparty-archived", "Архив"],
  ["shelf-risk-badge-below", "Ниже порога"], ["shelf-risk-badge-soon", "Скоро порог"], ["shelf-risk-badge-expired", "Просрочено"],
  ["draft", "Черновик"], ["in_review", "На проверке"], ["approved", "Утверждён"], ["ordered", "Заказан"], ["superseded", "Заменён"], ["archived", "Архив"],
  ["warning", "Внимание"], ["info", "Сведения"], ["success", "Готово"], ["warehouse-main", "Основной хаб"],
];
const profile: AccessProfile = { id: "00000000-0000-4000-8000-000000000001", full_name: "Проверочный пользователь", job_title: null, locale: "ru", is_active: true,
  user_type: "employee", counterparty_id: null, phone: null };

function Desktop() {
  return <main className="app-shell">
    <AppSidebar active="inventory" roles={[{ id: profile.id, code: "administrator", name: "Администратор" }]} profile={profile}/>
    <section className="workspace admin-workspace">
      <header className="topbar"><div><p className="eyebrow">Карточка партии</p><h1>W-2611 · SCAN-2</h1></div>
        <div className="topbar-actions"><span className="status batch-available">Доступна</span><a className="ghost button-link" href="#">К остаткам</a></div></header>
      <WorkflowHelp section="shipments"/>
      <section className="shipment-summary-grid">
        <article className="summary-card"><p>Остаток</p><strong>1 240 шт.</strong><small>свободно 860</small></article>
        <article className="summary-card"><p>Годен до</p><strong>15.06.2027</strong><small>осталось 197 дней</small></article>
        <article className="summary-card"><p>Себестоимость</p><strong>12,50 EUR</strong><small>по приходам</small></article>
      </section>
      <OperationTabs tabs={[{ id: "main", label: "Основное" }, { id: "items", label: "Движения", badge: 14 }, { id: "docs", label: "Документы", badge: 3 }]} activeTab="main">
        <section className="panel admin-section">
          <div className="panel-heading"><div><p className="eyebrow">Состояния</p><h2>Все статусы — точкой и словом</h2></div><span className="page-count">{statuses.length}</span></div>
          <div id="statuses" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>{statuses.map(([name, label]) => <span key={name} className={`status ${name}`}>{label}</span>)}</div>
        </section>
        <div/><div/>
      </OperationTabs>
      <section className="panel admin-section">
        <div className="panel-heading"><div><p className="eyebrow">Сообщения</p><h2>Предупреждения и ошибки</h2></div></div>
        <p className="setup-notice">Курс на дату прихода не найден: себестоимость в тенге — оценка.</p>
        <p className="danger-text">Списание больше свободного остатка: свободно 860 шт.</p>
        <p className="warning-text">Партия под инвентаризацией — перемещение заблокировано.</p>
        <p className="empty-state">Движений за выбранный период нет.</p>
        <form className="reference-form" onSubmit={event => event.preventDefault()}>
          <label>Причина<input name="reason" defaultValue="Пересорт по сроку"/></label>
          <label>Склад<select name="warehouse" defaultValue="ALM"><option value="ALM">Алматы</option><option value="AST">Астана</option></select></label>
          <label>Комментарий<textarea name="note" defaultValue="Три коробки с другим сроком"/></label>
          <button className="primary" type="submit">Провести</button>
          <button className="ghost" type="button">Отмена</button>
          <button className="danger-button" type="button">Отменить документ</button>
          <button className="ghost" type="button" disabled>Действие без права</button>
        </form>
      </section>
      <section className="panel admin-section alert-panel"><p className="eyebrow">Требует внимания</p><h2>3 партии с истекающим сроком</h2><a className="alert-link" href="#">Открыть контроль ОСГ →</a></section>
      <section className="panel admin-section">
        <div className="import-table-wrap"><table className="import-table"><thead><tr><th>Товар</th><th>Партия</th><th>Склад</th><th>Годен до</th><th>Доступно</th><th>Риск</th></tr></thead>
          <tbody><tr><td><strong>SCAN-1</strong><br/>Шоколад молочный 90 г</td><td>LOT-77</td><td>ALM</td><td>30.03.2027</td><td>1 200 шт.</td><td><span className="status warning">Критично</span></td></tr>
            <tr><td><strong>SCAN-3</strong><br/>Печенье овсяное 300 г</td><td>OAT-9</td><td>AST</td><td>20.01.2027</td><td>36 шт.</td><td><span className="status danger-text">Просрочено</span></td></tr></tbody></table></div>
      </section>
    </section>
  </main>;
}

function Phone() {
  return <MobileLayout>
    <h1 className="mobile-title">Отбор заказа</h1>
    <div className="mobile-card mobile-card-ok"><strong>Партия совпадает с резервом</strong><p>SCAN-2 · партия W-2611 · место A-02-01</p></div>
    <div className="mobile-card mobile-card-warning"><strong>Эта партия не из резерва заказа</strong><p>Возьмите партию W-2611, место A-02-01.</p></div>
    <p className="mobile-hint">Отобрано строк 1 из 3.</p>
  </MobileLayout>;
}

// The sign-in screen as src/app/login/page.tsx lays it out: the red brand panel stays the brand in both themes.
function SignIn() {
  return <main className="login-page">
    <AuthBrandPanel title="Рабочее пространство ARSEO" points={["Поставки и логистика", "Склад, документы и сертификация", "Продажи и аналитика"]}/>
    <section className="login-panel"><div className="login-card">
      <NexusWordmark className="login-wordmark"/>
      <h2>Вход в систему</h2>
      <p className="login-intro">Используйте корпоративную учётную запись.</p>
      <div className="login-notice">Демо-режим: Supabase будет подключён после создания проекта и добавления ключей.</div>
      <div className="login-error">Неверная электронная почта или пароль.</div>
      <form className="login-form" onSubmit={event => event.preventDefault()}>
        <label htmlFor="email">Электронная почта</label><input id="email" name="email" type="email" defaultValue="name@arseo.kz"/>
        <label htmlFor="password">Пароль</label><input id="password" name="password" type="password"/>
        <a className="forgot-link" href="#">Забыли пароль?</a>
        <button className="primary login-submit" type="submit">Войти</button>
      </form>
      <small className="login-help">Доступ выдаёт администратор Nexus-ARSEO.</small>
    </div></section>
  </main>;
}

const view = new URLSearchParams(location.search).get("view") ?? "desktop";
createRoot(document.getElementById("root")!).render(view === "phone" ? <Phone/> : view === "sign-in" ? <SignIn/> : <Desktop/>);
