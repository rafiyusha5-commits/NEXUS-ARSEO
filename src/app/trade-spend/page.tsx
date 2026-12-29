import Link from "next/link";
import { AppSidebar } from "@/components/app-sidebar";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { PeriodFilter } from "@/components/period-filter";
import { requirePageUser } from "@/lib/auth/access";
import { money, percent } from "@/lib/analytics/profitability";
import { selectAll } from "@/lib/supabase/select-all";
import {
  CLAIM_FLAGS, CLAIM_STATUS, KIND_LABELS, PAYMENT_STATUS, PERIOD_LABELS, TABS, TERM_STATUS, differenceText, parseTradeParams, periodName, promoVerdict,
  type AccrualReport, type PaymentKind, type TradeAct, type PromoClaim, type PromoClaimImport, type PromoResults, type TradeProfitReport,
} from "@/lib/trade-spend/labels";
import { IMPORT_PROBLEMS } from "@/lib/promo-claims/chain-report";
import {
  approvePromoClaim, approveTradePayment, approveTradeTerm, cancelPromoClaim, cancelTradePayment, cancelTradeTerm, createPromoClaim, createTradePayment,
  createTradeTerm, endTradeTerm, importPromoClaimFile, markTradePaymentPaid, removePromoClaimLine, setPromoClaimLine,
} from "./actions";
import { TradeActsPanel } from "./trade-acts-panel";

export const dynamic = "force-dynamic";

const date = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty" }).format(new Date(`${value}T00:00:00`)) : "—";
const name = (value: { short_name: string | null; legal_name: string } | Array<{ short_name: string | null; legal_name: string }> | null) => {
  const one = Array.isArray(value) ? value[0] : value;
  return one ? one.short_name || one.legal_name : "—";
};
type Party = { short_name: string | null; legal_name: string } | Array<{ short_name: string | null; legal_name: string }> | null;
type Term = {
  id: string; customer_id: string; kind: "retro_bonus" | "data_fee"; percent: string; period: string; valid_from: string; valid_to: string | null;
  contract_reference: string | null; note: string | null; status: string; cancellation_reason: string | null; customer: Party;
};
type Payment = {
  id: string; customer_id: string; kind: PaymentKind; period_start: string; period_end: string; amount: string; amount_includes_vat: boolean;
  document_number: string | null; document_date: string | null; note: string | null; status: string; paid_on: string | null;
  payment_reference: string | null; cancellation_reason: string | null; customer: Party; currency: { code: string } | Array<{ code: string }> | null;
  program: { name: string } | Array<{ name: string }> | null;
};

// Trade spend of customers (owner decisions of 05.12.2026, docs/trade-spend.md): the conditions of each chain (retro
// bonus, payment for sales data), what the chains invoice (marketing payments, promo bonuses), what the conditions accrue
// by month or quarter, and the profit of each customer after all of it. Approval: the Director or the Executive Director.
export default async function TradeSpendPage({ searchParams }: { searchParams: Promise<{ tab?: string; from?: string; to?: string; program?: string; success?: string; error?: string }> }) {
  const params = await searchParams;
  const { profile, roles, supabase, permissions: can } = await requirePageUser(
    ["trade_spend.view", "trade_spend.manage", "trade_spend.approve", "finance.pay", "reports.view", "prices.purchase.view"] as const);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Almaty" }).format(new Date());
  const parsed = parseTradeParams(params, today);
  const { from, to } = parsed;
  const shell = (body: React.ReactNode) => <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="trade-spend"/>
    <section className="workspace admin-workspace">
      <header className="topbar"><div><p className="eyebrow">Продажи</p><h1>Торговые затраты</h1></div></header>
      {params.error && <div className="login-error admin-message" role="alert">{params.error}</div>}
      {params.success && <div className="login-success admin-message" role="status">{params.success}</div>}
      {body}
    </section></main>;
  if (!can["trade_spend.view"]) return shell(<div className="login-error admin-message">Нет доступа к торговым затратам.</div>);

  const seesProfit = can["reports.view"] && can["prices.purchase.view"];
  // Without purchase prices the profit is closed: such an employee starts on the accruals.
  const tab = params.tab || seesProfit ? parsed.tab : "accruals";
  const keep = { tab };
  const hidden = <><input type="hidden" name="tab" value={tab}/><input type="hidden" name="return_from" value={from}/><input type="hidden" name="return_to" value={to}/></>;
  const tabs = <nav className="operation-tab-list" aria-label="Раздел торговых затрат">{TABS.map(([key, label]) =>
    <Link key={key} className="operation-tab-button" aria-current={key === tab ? "page" : undefined} href={`/trade-spend?tab=${key}&from=${from}&to=${to}`}>{label}</Link>)}</nav>;
  const customers = can["trade_spend.manage"] && (tab === "terms" || tab === "payments" || tab === "promo")
    ? (await selectAll((start, end) => supabase.from("counterparties").select("id,short_name,legal_name").contains("roles", ["customer"]).eq("status", "active")
        .order("legal_name").order("id").range(start, end))).data ?? []
    : [];
  const customerSelect = <label>Клиент<select name="customer_id" required defaultValue=""><option value="" disabled>Выберите сеть</option>
    {customers.map(customer => <option key={customer.id} value={customer.id}>{customer.short_name || customer.legal_name}</option>)}</select></label>;

  if (tab === "promo") {
    const { data, error } = await supabase.rpc("promo_results", { p_from: from, p_to: to });
    const report = data as PromoResults | null;
    const selected = report?.rows.find(row => row.program_id === params.program) ?? null;
    const claims = selected ? ((await supabase.rpc("promo_claims_of", { p_program_id: selected.program_id })).data ?? []) as PromoClaim[] : [];
    // The last reading of a file into each claim, with the rows that did not become lines.
    const imports = new Map<string, PromoClaimImport>();
    if (claims.length) {
      const { data: rows } = await supabase.from("promo_claim_imports")
        .select("id, claim_id, file_name, sheet_name, rows_read, lines_saved, claimed_total, file_total, problems, created_at")
        .in("claim_id", claims.map(claim => claim.id)).order("created_at", { ascending: false }).limit(200);
      for (const row of (rows ?? []) as PromoClaimImport[]) if (!imports.has(row.claim_id)) imports.set(row.claim_id, row);
    }
    const withProgram = <>{hidden}<input type="hidden" name="return_program" value={selected?.program_id ?? ""}/></>;
    const pieces = (value: string | null | undefined) => value == null ? "—" : Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 1 });
    return shell(<>{tabs}
      <PeriodFilter action="/trade-spend" from={from} to={to} today={today} keep={keep}/>
      {error && <div className="setup-notice">Не удалось посчитать итоги промо. Обновите страницу; если ошибка повторится, сообщите администратору.</div>}
      {report && <section className="panel admin-section">
        <div className="panel-heading"><div><p className="eyebrow">Утверждённые промо, которые идут в {date(from)} — {date(to)}</p><h2>Итоги промо</h2></div><span className="page-count">{report.rows.length}</span></div>
        <p className="form-help">Обычные отгрузки — среднее за 8 недель до акции, пересчитанное на её дни. Прирост — отгрузки сети за акцию минус обычные. Дополнительная прибыль — прирост × валовая прибыль штуки в акцию. Затраты акции — утверждённые акционные бонусы (по расшифровкам сети) и маркетинговые выплаты к этому промо, без НДС. Акция окупилась, если дополнительная прибыль больше затрат.{!report.profit_visible && " Прибыль и окупаемость видны только с правами «Отчёты: просмотр» и «Закупочные цены и себестоимость»."}</p>
        <div className="import-table-wrap"><table className="import-table">
          <thead><tr><th>Промо</th><th>Обычно, шт.</th><th>В акцию, шт.</th><th>Прирост: план / факт</th><th>Выручка без НДС</th><th>Доп. прибыль</th><th>Затраты акции</th><th>Итог</th><th>Расшифровки</th></tr></thead>
          <tbody>{report.rows.map(row => <tr key={row.program_id} className={row.result != null && Number(row.result) < 0 && row.finished ? "has-error" : ""}>
            <td><Link href={`/trade-spend?tab=promo&from=${from}&to=${to}&program=${row.program_id}`}>{row.name} · v{row.version}</Link><br/><small>{row.customer ?? "все клиенты"} · {date(row.starts_on)} — {date(row.ends_on)}</small>{row.incomplete && <><br/><small className="load-warning-text">есть отгрузки без цены или себестоимости</small></>}</td>
            <td>{pieces(row.usual_pieces)}</td><td>{pieces(row.promo_pieces)}</td><td>{pieces(row.planned_uplift)} / <strong>{pieces(row.extra_pieces)}</strong></td>
            <td>{money(row.revenue_net)}</td><td>{money(row.extra_profit)}</td>
            <td>{money(row.costs)}<br/><small>бонусы {money(row.promo_bonus)} · маркетинг {money(row.marketing_payment)}</small>{row.payments_without_rate > 0 && <><br/><small className="load-warning-text">без курса или НДС: {row.payments_without_rate}</small></>}</td>
            <td><strong>{money(row.result)}</strong>{row.roi_pct != null && <><br/><small>{percent(row.roi_pct)} к затратам</small></>}{promoVerdict(row) && <><br/><small>{promoVerdict(row)}</small></>}</td>
            <td>{row.claims_approved} утв.{row.claim_drafts > 0 && <>, {row.claim_drafts} черн.</>}</td>
          </tr>)}</tbody>
        </table></div>
        {!report.rows.length && <p className="empty-state">Утверждённых промо в этом периоде нет.</p>}
      </section>}
      {selected && <section className="panel admin-section">
        <div className="panel-heading"><div><p className="eyebrow">{selected.customer ?? "Все клиенты"} · {date(selected.starts_on)} — {date(selected.ends_on)}</p><h2>{selected.name} · v{selected.version}</h2></div></div>
        <div className="import-table-wrap"><table className="import-table">
          <thead><tr><th>Товар</th><th>Скидка</th><th>8 недель до акции, шт.</th><th>Обычно за акцию</th><th>В акцию</th><th>Прирост: план / факт</th><th>Прибыль штуки</th><th>Доп. прибыль</th></tr></thead>
          <tbody>{selected.products.map(product => <tr key={product.product_id}>
            <td>{product.product}</td><td>{percent(product.discount_pct)}</td><td>{pieces(product.base_pieces)}</td><td>{pieces(product.usual_pieces)}</td>
            <td>{pieces(product.promo_pieces)}</td><td>{pieces(product.planned_uplift)} / <strong>{pieces(product.extra_pieces)}</strong></td>
            <td>{money(product.profit_per_piece)}</td><td>{money(product.extra_profit)}</td>
          </tr>)}</tbody>
        </table></div>
        <h3>Расшифровки сети</h3>
        <p className="form-help">Сеть присылает, сколько штук продала в акцию, и сумму к возмещению. Загрузите её файл Excel (.xlsx) в расшифровку: Nexus найдёт в нём колонки штрих-кода, количества и суммы компенсации (если колонки повторяются по магазинам — берёт группу «Итого»), узнает товары по штрих-коду и сохранит строки; что не узнал — покажет списком. Строки можно и ввести вручную. Nexus считает, сколько должно получиться: штуки × скидка строки промо × наша цена сети (средняя по нашим отгрузкам ей этого товара за акцию и 8 недель до неё, с НДС), и сравнивает штуки с тем, что мы ей отгрузили. Утверждённая расшифровка становится акционным бонусом этого промо и ждёт оплаты на вкладке «Выплаты сетям».</p>
        {claims.map(claim => <article key={claim.id} className="panel admin-section">
          <p><strong>{claim.document_number ?? "Без номера"}</strong>{claim.document_date && <> от {date(claim.document_date)}</>} · {claim.customer} · {CLAIM_STATUS[claim.status]}{claim.payment_status && <> · бонус: {PAYMENT_STATUS[claim.payment_status] ?? claim.payment_status}</>} · заявлено {money(claim.claimed)} ₸</p>
          {claim.cancellation_reason && <p className="form-help">{claim.cancellation_reason}</p>}
          <div className="import-table-wrap"><table className="import-table">
            <thead><tr><th>Товар</th><th>Продано, шт.</th><th>Заявлено</th><th>По скидке должно быть</th><th>Разница</th><th>Мы отгрузили, шт.</th>{claim.status === "draft" && can["trade_spend.manage"] && <th/>}</tr></thead>
            <tbody>{claim.lines.map(line => <tr key={line.id} className={line.flags.length ? "has-error" : ""}>
              <td>{line.product}{line.flags.map(flag => <span key={flag}><br/><small className="load-warning-text">{CLAIM_FLAGS[flag] ?? flag}</small></span>)}</td>
              <td>{pieces(line.quantity_pieces)}</td><td>{money(line.claimed_amount)}</td>
              <td>{money(line.expected_amount)}<br/><small>{percent(line.discount_pct)} × {money(line.price_per_piece)}</small></td>
              <td>{money(line.difference)}</td><td>{pieces(line.shipped_pieces)}</td>
              {claim.status === "draft" && can["trade_spend.manage"] && <td><form action={removePromoClaimLine}>{withProgram}<input type="hidden" name="line_id" value={line.id}/><PendingSubmitButton pendingText="…" className="ghost">Удалить</PendingSubmitButton></form></td>}
            </tr>)}</tbody>
          </table></div>
          {claim.status === "draft" && can["trade_spend.manage"] && <form action={setPromoClaimLine} className="reference-form">{withProgram}<input type="hidden" name="claim_id" value={claim.id}/>
              <label>Товар<select name="product_id" required defaultValue=""><option value="" disabled>Товар промо</option>{selected.products.filter(product => Number(product.discount_pct) > 0).map(product => <option key={product.product_id} value={product.product_id}>{product.product}</option>)}</select></label>
              <label>Продано, шт.<input name="quantity_pieces" inputMode="decimal" required/></label>
              <label>Заявлено, ₸<input name="claimed_amount" inputMode="decimal" required/></label>
              <PendingSubmitButton pendingText="…" className="ghost">Сохранить строку</PendingSubmitButton></form>}
          {claim.status === "draft" && can["trade_spend.manage"] && <form action={importPromoClaimFile} className="reference-form">{withProgram}<input type="hidden" name="claim_id" value={claim.id}/>
              <label>Файл сети (.xlsx)<input type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required/></label>
              <PendingSubmitButton pendingText="Читаем файл…" className="ghost">Загрузить файл сети</PendingSubmitButton></form>}
          {(() => {
            const last = imports.get(claim.id);
            if (!last) return null;
            const fileTotal = last.file_total == null ? null : Number(last.file_total);
            return <div className="admin-section">
              <p className="form-help">Последний файл: «{last.file_name}»{last.sheet_name && <>, лист «{last.sheet_name}»</>} · {new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", dateStyle: "short", timeStyle: "short" }).format(new Date(last.created_at))} · строк с товарами {last.rows_read}, сохранено {last.lines_saved} на {money(last.claimed_total)} ₸{fileTotal != null && <> · итог в файле {money(fileTotal)} ₸</>}</p>
              {fileTotal != null && Math.abs(fileTotal - Number(last.claimed_total)) >= 1 && <p className="load-warning-text">Сохранено не всё, что в итоге файла: разница {money(fileTotal - Number(last.claimed_total))} ₸ — смотрите нераспознанные строки.</p>}
              {last.problems.length > 0 && <div className="import-table-wrap"><table className="import-table">
                <thead><tr><th>Строка файла</th><th>Штрих-код</th><th>Товар в файле</th><th>Шт.</th><th>Сумма</th><th>Почему не сохранена</th></tr></thead>
                <tbody>{last.problems.map((problem, index) => <tr key={index} className="has-error">
                  <td>{problem.row ?? "—"}</td><td>{problem.barcode || "—"}</td><td>{problem.name || "—"}</td>
                  <td>{problem.quantity ? pieces(problem.quantity) : "—"}</td><td>{problem.amount ? money(problem.amount) : "—"}</td>
                  <td>{IMPORT_PROBLEMS[problem.reason] ?? problem.reason}</td>
                </tr>)}</tbody>
              </table></div>}
            </div>;
          })()}
          <div className="trade-actions">
            {claim.status === "draft" && can["trade_spend.approve"] && claim.lines.length > 0 && <form action={approvePromoClaim}>{withProgram}<input type="hidden" name="claim_id" value={claim.id}/><PendingSubmitButton pendingText="…" className="primary">Утвердить на {money(claim.claimed)} ₸</PendingSubmitButton></form>}
            {(claim.status === "draft" ? can["trade_spend.manage"] : claim.status === "approved" && claim.payment_status !== "paid" && can["trade_spend.approve"]) && <form action={cancelPromoClaim} className="inline-form">{withProgram}<input type="hidden" name="claim_id" value={claim.id}/><input name="reason" required minLength={3} maxLength={500} placeholder="Причина отмены" aria-label="Причина отмены"/><PendingSubmitButton pendingText="…" className="ghost">Отменить</PendingSubmitButton></form>}
          </div>
        </article>)}
        {!claims.length && <p className="empty-state">Расшифровок пока нет.</p>}
        {can["trade_spend.manage"] && <form action={createPromoClaim} className="reference-form">{withProgram}<input type="hidden" name="program_id" value={selected.program_id}/>
          {selected.customer_id ? <input type="hidden" name="customer_id" value={selected.customer_id}/> : customerSelect}
          <label>Номер расшифровки<input name="document_number" maxLength={100}/></label>
          <label>Дата<input name="document_date" type="date"/></label>
          <label>Примечание<input name="note" maxLength={1000}/></label>
          <label>Файл сети (.xlsx), можно позже<input type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/></label>
          <PendingSubmitButton pendingText="Создаём…" className="primary">Новая расшифровка</PendingSubmitButton>
        </form>}
      </section>}
    </>);
  }

  if (tab === "profit") {
    if (!seesProfit) return shell(<>{tabs}<div className="setup-notice">Прибыль после торговых затрат видна только с правами «Отчёты: просмотр» и «Закупочные цены и себестоимость». Начисления, условия и выплаты — на соседних вкладках.</div></>);
    const { data, error } = await supabase.rpc("customer_trade_profitability", { p_from: from, p_to: to });
    const report = data as TradeProfitReport | null;
    const totals = report?.totals;
    return shell(<>{tabs}
      <PeriodFilter action="/trade-spend" from={from} to={to} today={today} keep={keep}/>
      {error && <div className="setup-notice">Не удалось построить отчёт. Обновите страницу; если ошибка повторится, сообщите администратору.</div>}
      {report && totals && <>
        <section className="shipment-summary-grid">
          <article className="summary-card"><p>Валовая прибыль, KZT</p><strong>{money(totals.profit)}</strong><small>выручка без НДС {money(totals.revenue_net)}</small></article>
          <article className="summary-card"><p>Торговые затраты без НДС</p><strong>{money(totals.trade_spend)}</strong><small>ретро {money(totals.retro_bonus)} · данные {money(totals.data_fee)} · маркетинг {money(totals.marketing_payment)} · акции {money(totals.promo_bonus)}</small></article>
          <article className="summary-card"><p>Прибыль после торговых затрат</p><strong>{money(totals.profit_after)}</strong><small>неполных строк продаж: {totals.incomplete_lines} из {totals.lines}{Number(totals.payments_without_rate) ? ` · выплат без курса или ставки НДС: ${totals.payments_without_rate}` : ""}</small></article>
        </section>
        <section className="panel admin-section">
          <div className="panel-heading"><div><p className="eyebrow">{date(from)} — {date(to)}, в тенге без НДС</p><h2>Прибыль по клиентам после торговых затрат</h2></div><span className="page-count">{report.rows.length}</span></div>
          <p className="form-help">Валовая прибыль — та же, что в «Аналитика → Прибыльность» по клиентам: только отгруженное, по строкам с полными данными. Ретро-бонус и плата за данные — процент утверждённого условия от каждой отгрузки за вычетом возвратов, без НДС (сеть выставит ту же сумму с НДС, см. «Начисления»). Маркетинговые выплаты и акционные бонусы — утверждённые и оплаченные, без НДС; если их период шире отчёта, в отчёт входит доля по дням. Сортировка: сначала клиенты с наименьшей прибылью после затрат.</p>
          <div className="import-table-wrap"><table className="import-table">
            <thead><tr><th>Клиент</th><th>Выручка без НДС</th><th>Валовая прибыль</th><th>Ретро-бонус</th><th>Плата за данные</th><th>Маркетинг</th><th>Акционные бонусы</th><th>Затраты, % выручки</th><th>Прибыль после затрат</th><th>Маржа до / после</th></tr></thead>
            <tbody>{report.rows.map(row => <tr key={row.customer_id} className={Number(row.profit_after) < 0 ? "has-error" : ""}>
              <td>{row.name}{row.incomplete_lines > 0 && <><br/><small>неполных строк продаж: {row.incomplete_lines}</small></>}{row.payments_without_rate > 0 && <><br/><small className="load-warning-text">выплат без курса или ставки НДС: {row.payments_without_rate}</small></>}</td>
              <td>{money(row.revenue_net)}</td><td>{money(row.profit)}</td><td>{money(row.retro_bonus)}</td><td>{money(row.data_fee)}</td>
              <td>{money(row.marketing_payment)}</td><td>{money(row.promo_bonus)}</td><td>{percent(row.trade_share_pct)}</td>
              <td><strong>{money(row.profit_after)}</strong></td><td>{percent(row.margin_pct)} / {percent(row.margin_after_pct)}</td>
            </tr>)}</tbody>
          </table></div>
          {!report.rows.length && <p className="empty-state">За период нет ни отгрузок, ни торговых затрат.</p>}
        </section>
      </>}
    </>);
  }

  if (tab === "accruals") {
    const { data, error } = await supabase.rpc("trade_accruals", { p_from: from, p_to: to });
    const report = data as AccrualReport | null;
    return shell(<>{tabs}
      <PeriodFilter action="/trade-spend" from={from} to={to} today={today} keep={keep}/>
      {error && <div className="setup-notice">Не удалось рассчитать начисления. Обновите страницу; если ошибка повторится, сообщите администратору.</div>}
      {report && <section className="panel admin-section">
        <div className="panel-heading"><div><p className="eyebrow">Периоды условий, которые попадают в {date(from)} — {date(to)}</p><h2>Начисления по условиям клиентов</h2></div><span className="page-count">{report.rows.length}</span></div>
        <p className="form-help">База — отгрузки минус возвраты за весь месяц или квартал условия, с НДС, в тенге по официальному курсу дня отгрузки. «Выставлено» — утверждённые и оплаченные выплаты того же вида за тот же период. Разница показывает, сколько сеть выставила больше или меньше, чем следует по условию.</p>
        <div className="import-table-wrap"><table className="import-table">
          <thead><tr><th>Клиент</th><th>Условие</th><th>Период</th><th>Оборот с НДС</th><th>Начислено с НДС</th><th>Выставлено</th><th>Оплачено</th><th>Разница</th></tr></thead>
          <tbody>{report.rows.map(row => <tr key={`${row.term_id}-${row.period_start}`} className={Number(row.invoiced) && Math.abs(Number(row.difference)) >= 0.005 ? "has-error" : ""}>
            <td>{row.customer ?? "—"}</td>
            <td>{KIND_LABELS[row.kind]} {percent(row.percent)}</td>
            <td>{periodName(row.period, row.period_start)}{(row.from !== row.period_start || row.to !== row.period_end) && <><br/><small>условие действует {date(row.from)} — {date(row.to)}</small></>}</td>
            <td>{money(row.base_gross)}{row.incomplete_lines > 0 && <><br/><small className="load-warning-text">строк без цены или курса: {row.incomplete_lines}</small></>}</td>
            <td><strong>{money(row.accrual_gross)}</strong><br/><small>без НДС {money(row.accrual_net)}</small></td>
            <td>{money(row.invoiced)}{Number(row.drafts) > 0 && <><br/><small>черновики {money(row.drafts)}</small></>}{row.no_rate > 0 && <><br/><small className="load-warning-text">без курса: {row.no_rate}</small></>}</td>
            <td>{money(row.paid)}</td>
            <td>{Number(row.invoiced) ? money(row.difference) : "—"}<br/><small>{differenceText(row)}</small></td>
          </tr>)}</tbody>
        </table></div>
        {!report.rows.length && <p className="empty-state">Утверждённых условий на этот период нет.</p>}
      </section>}
    </>);
  }

  if (tab === "terms") {
    const { data, error } = await supabase.from("customer_trade_terms")
      .select("id,customer_id,kind,percent,period,valid_from,valid_to,contract_reference,note,status,cancellation_reason,customer:counterparties!customer_trade_terms_customer_id_fkey(short_name,legal_name)")
      .order("status").order("valid_from", { ascending: false }).limit(500);
    const terms = (data ?? []) as unknown as Term[];
    return shell(<>{tabs}
      {error && <div className="setup-notice">Не удалось загрузить условия. Обновите страницу.</div>}
      {can["trade_spend.manage"] && <section className="panel admin-section"><p className="eyebrow">Новое условие</p><h2>Процент от оборота клиента</h2>
        <form action={createTradeTerm} className="reference-form">{hidden}{customerSelect}
          <label>Вид<select name="kind" defaultValue="retro_bonus"><option value="retro_bonus">Ретро-бонус</option><option value="data_fee">Плата за данные о продажах</option></select></label>
          <label>Процент<input name="percent" inputMode="decimal" required placeholder="5"/></label>
          <label>Период начисления<select name="period" defaultValue="month"><option value="month">ежемесячно</option><option value="quarter">ежеквартально</option></select></label>
          <label>Действует с<input name="valid_from" type="date" required/></label>
          <label>по (необязательно)<input name="valid_to" type="date"/></label>
          <label>Договор<input name="contract_reference" maxLength={200} placeholder="№ и дата договора"/></label>
          <label>Примечание<input name="note" maxLength={1000}/></label>
          <PendingSubmitButton pendingText="Сохраняем…" className="primary">Сохранить черновик</PendingSubmitButton>
        </form>
        <p className="form-help">Процент считается от отгрузок минус возвраты, с НДС. Черновик утверждают Директор или Исполнительный директор; утверждённое условие не меняется — его закрывают датой и вносят новое.</p></section>}
      <section className="panel admin-section">
        <div className="panel-heading"><div><p className="eyebrow">Ретро-бонусы и плата за данные</p><h2>Условия клиентов</h2></div><span className="page-count">{terms.length}</span></div>
        <div className="import-table-wrap"><table className="import-table">
          <thead><tr><th>Клиент</th><th>Условие</th><th>Действует</th><th>Договор</th><th>Статус</th><th>Действия</th></tr></thead>
          <tbody>{terms.map(term => <tr key={term.id}>
            <td>{name(term.customer)}</td>
            <td>{KIND_LABELS[term.kind]} {percent(term.percent)}, {PERIOD_LABELS[term.period]}{term.note && <><br/><small>{term.note}</small></>}</td>
            <td>{date(term.valid_from)} — {term.valid_to ? date(term.valid_to) : "бессрочно"}</td>
            <td>{term.contract_reference ?? "—"}</td>
            <td>{TERM_STATUS[term.status] ?? term.status}{term.cancellation_reason && <><br/><small>{term.cancellation_reason}</small></>}</td>
            <td><div className="trade-actions">
              {term.status === "draft" && can["trade_spend.approve"] && <form action={approveTradeTerm}>{hidden}<input type="hidden" name="term_id" value={term.id}/><PendingSubmitButton pendingText="…" className="primary">Утвердить</PendingSubmitButton></form>}
              {term.status === "approved" && can["trade_spend.approve"] && <form action={endTradeTerm} className="inline-form">{hidden}<input type="hidden" name="term_id" value={term.id}/><input type="date" name="valid_to" required aria-label="Действует по"/><PendingSubmitButton pendingText="…" className="ghost">Закрыть датой</PendingSubmitButton></form>}
              {(term.status === "draft" ? can["trade_spend.manage"] : term.status === "approved" && can["trade_spend.approve"]) && <form action={cancelTradeTerm} className="inline-form">{hidden}<input type="hidden" name="term_id" value={term.id}/><input name="reason" required minLength={3} maxLength={500} placeholder="Причина отмены" aria-label="Причина отмены"/><PendingSubmitButton pendingText="…" className="ghost">Отменить</PendingSubmitButton></form>}
            </div></td>
          </tr>)}</tbody>
        </table></div>
        {!terms.length && !error && <p className="empty-state">Условий пока нет.</p>}
      </section>
    </>);
  }

  const [{ data, error }, { data: currencies }, { data: programs }, { data: actsData }] = await Promise.all([
    supabase.from("trade_payments")
      .select("id,customer_id,kind,period_start,period_end,amount,amount_includes_vat,document_number,document_date,note,status,paid_on,payment_reference,cancellation_reason,customer:counterparties!trade_payments_customer_id_fkey(short_name,legal_name),currency:currencies(code),program:commercial_programs(name)")
      .lte("period_start", to).gte("period_end", from).order("period_start", { ascending: false }).order("created_at", { ascending: false }).limit(500),
    can["trade_spend.manage"] ? supabase.from("currencies").select("id,code").order("code") : Promise.resolve({ data: [] as Array<{ id: string; code: string }> }),
    can["trade_spend.manage"] ? supabase.from("commercial_programs").select("id,name,version,starts_on,ends_on,customer:counterparties(short_name,legal_name)")
      .eq("kind", "promotion").in("status", ["approved", "ordered"]).order("starts_on", { ascending: false }).limit(200)
      : Promise.resolve({ data: [] as Array<{ id: string; name: string; version: number; starts_on: string; ends_on: string; customer: Party }> }),
    supabase.rpc("trade_acts_open"),
  ]);
  const acts = (actsData ?? []) as TradeAct[];
  const payments = (data ?? []) as unknown as Payment[];
  const kzt = (currencies ?? []).find(currency => currency.code === "KZT")?.id;
  return shell(<>{tabs}
    <PeriodFilter action="/trade-spend" from={from} to={to} today={today} keep={keep}/>
    {error && <div className="setup-notice">Не удалось загрузить выплаты. Обновите страницу.</div>}
    <TradeActsPanel acts={acts} customers={customers} programs={programs ?? []} canManage={Boolean(can["trade_spend.manage"])} hidden={hidden}/>
    {can["trade_spend.manage"] && <section className="panel admin-section"><p className="eyebrow">Счёт, акт или расшифровка сети</p><h2>Новая выплата</h2>
      <form action={createTradePayment} className="reference-form">{hidden}{customerSelect}
        <label>Вид<select name="kind" defaultValue="marketing_payment">{(Object.keys(KIND_LABELS) as PaymentKind[]).map(kind => <option key={kind} value={kind}>{KIND_LABELS[kind]}</option>)}</select></label>
        <label>Период с<input name="period_start" type="date" required/></label>
        <label>по<input name="period_end" type="date" required/></label>
        <label>Сумма<input name="amount" inputMode="decimal" required placeholder="112000"/></label>
        <label>Валюта<select name="currency_id" required defaultValue={kzt ?? ""}>{(currencies ?? []).map(currency => <option key={currency.id} value={currency.id}>{currency.code}</option>)}</select></label>
        <label className="check-label"><input type="checkbox" name="amount_includes_vat" defaultChecked/> Сумма с НДС</label>
        <label>Промо (для акционного бонуса или маркетинга акции)<select name="commercial_program_id" defaultValue=""><option value="">Не относится к промо</option>
          {(programs ?? []).map(program => <option key={program.id} value={program.id}>{program.name} · v{program.version} · {date(program.starts_on)}–{date(program.ends_on)} · {program.customer ? name(program.customer) : "все клиенты"}</option>)}</select></label>
        <label>Документ сети<input name="document_number" maxLength={100} placeholder="№ счёта или акта"/></label>
        <label>Дата документа<input name="document_date" type="date"/></label>
        <label>Примечание<input name="note" maxLength={1000}/></label>
        <PendingSubmitButton pendingText="Сохраняем…" className="primary">Сохранить черновик</PendingSubmitButton>
      </form>
      <p className="form-help">Ретро-бонус и плату за данные вносите за тот же месяц или квартал, что в условии клиента: тогда на вкладке «Начисления» видно расхождение с расчётом. Акционный бонус всегда относится к утверждённому промо этой сети. Сумму из документа сети вносите как есть; НДС вычитается при расчёте прибыли.</p></section>}
    <section className="panel admin-section">
      <div className="panel-heading"><div><p className="eyebrow">Периоды выплат, которые попадают в {date(from)} — {date(to)}</p><h2>Выплаты сетям</h2></div><span className="page-count">{payments.length}</span></div>
      <div className="import-table-wrap"><table className="import-table">
        <thead><tr><th>Клиент</th><th>Вид</th><th>Период</th><th>Сумма</th><th>Документ</th><th>Статус</th><th>Действия</th></tr></thead>
        <tbody>{payments.map(payment => {
          const currency = Array.isArray(payment.currency) ? payment.currency[0] : payment.currency;
          const program = Array.isArray(payment.program) ? payment.program[0] : payment.program;
          return <tr key={payment.id}>
            <td>{name(payment.customer)}</td>
            <td>{KIND_LABELS[payment.kind]}{program && <><br/><small>{program.name}</small></>}{payment.note && <><br/><small>{payment.note}</small></>}</td>
            <td>{date(payment.period_start)} — {date(payment.period_end)}</td>
            <td>{money(payment.amount)} {currency?.code}<br/><small>{payment.amount_includes_vat ? "с НДС" : "без НДС"}</small></td>
            <td>{payment.document_number ?? "—"}{payment.document_date && <><br/><small>{date(payment.document_date)}</small></>}</td>
            <td>{PAYMENT_STATUS[payment.status] ?? payment.status}{payment.paid_on && <><br/><small>{date(payment.paid_on)}{payment.payment_reference ? ` · ${payment.payment_reference}` : ""}</small></>}{payment.cancellation_reason && <><br/><small>{payment.cancellation_reason}</small></>}</td>
            <td><div className="trade-actions">
              {payment.status === "draft" && can["trade_spend.approve"] && <form action={approveTradePayment}>{hidden}<input type="hidden" name="payment_id" value={payment.id}/><PendingSubmitButton pendingText="…" className="primary">Утвердить</PendingSubmitButton></form>}
              {payment.status === "approved" && can["finance.pay"] && <form action={markTradePaymentPaid} className="inline-form">{hidden}<input type="hidden" name="payment_id" value={payment.id}/><input type="date" name="paid_on" required defaultValue={today} max={today} aria-label="Дата оплаты"/><input name="payment_reference" maxLength={200} placeholder="№ платёжки" aria-label="Номер платёжного поручения"/><PendingSubmitButton pendingText="…" className="ghost">Оплачено</PendingSubmitButton></form>}
              {(payment.status === "draft" ? can["trade_spend.manage"] : payment.status === "approved" && can["trade_spend.approve"]) && <form action={cancelTradePayment} className="inline-form">{hidden}<input type="hidden" name="payment_id" value={payment.id}/><input name="reason" required minLength={3} maxLength={500} placeholder="Причина отмены" aria-label="Причина отмены"/><PendingSubmitButton pendingText="…" className="ghost">Отменить</PendingSubmitButton></form>}
            </div></td>
          </tr>;
        })}</tbody>
      </table></div>
      {!payments.length && !error && <p className="empty-state">Выплат за период нет.</p>}
    </section>
  </>);
}
