"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { advanceFromBankLine, ignoreBankLine, linkBankLineToPayment, payExpenseFromBankLine, resetBankLine } from "@/app/finance/bank/actions";
import { resolveBankLineAction } from "@/app/finance/receivables/actions";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { plural } from "@/lib/documents/todo-list";
import { BANK_VIEWS, bankHref, bankView, byDay, customerHint, decidedOutgoing, decision, incomingPayment, nextPayment, outgoingPayment,
  type BankCustomer, type BankPayment, type BankView, type DecidedOutgoing, type IncomingLine } from "@/lib/finance/bank-list";
import { OUTGOING_CATEGORIES, candidateReason, type OutgoingLine } from "@/lib/finance/bank-outgoing";
import { expenseTypeLabel } from "@/lib/finance/payables";
import { MATCHED_HOW, money } from "@/lib/finance/receivables";
import { dayText } from "@/lib/ui/format";
import { LIST_STEP, findInList, searchText } from "@/lib/ui/list-search";

type Customer = BankCustomer & { names: (string | null)[] };
const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
const payments = (n: number) => `${n.toLocaleString("ru-RU")} ${plural(n, "платёж", "платежа", "платежей")}`;
const CUSTOMERS_SHOWN = 8;

/** React resets a form when its action ends. After a refusal of the database what was entered stays for a correction; after a
 *  decision the card shows another payment with its own new forms. */
const keepEntered = (event: FormEvent) => event.preventDefault();
const Facts = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="cost-values">{rows.filter(([, value]) => value).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;

/** Whose payment it is: the proposed customer or one found by a name or BIN, then one press. */
function Incoming({ line, at, customers, decided }: { line: IncomingLine; at: ReactNode; customers: readonly Customer[]; decided: readonly IncomingLine[] }) {
  const hint = customerHint(line, customers, decided);
  const [chosen, setChosen] = useState<string | null>(hint?.id ?? null);
  const [query, setQuery] = useState("");
  const customer = customers.find(item => item.id === chosen);
  const bin = (line.bin ?? "").replace(/\D/g, "");
  const same = bin ? customers.filter(item => (item.bin ?? "").replace(/\D/g, "") === bin) : [];
  const found = query.trim() ? findInList(customers.map(item => ({ ...item, text: searchText(item.name, item.bin, ...item.names) })), { query, filter: null }) : same.length > 1 ? same : [];
  return <>
    <h3>Чей это платёж?</h3>
    {customer ? <form action={resolveBankLineAction} className="bank-answer">{at}<input type="hidden" name="action" value="match"/><input type="hidden" name="customer_id" value={customer.id}/>
      <p><b>{customer.name}</b><small>{hint?.id === customer.id ? `Подсказка: ${hint.why}` : customer.bin ? `БИН ${customer.bin}` : "БИН в карточке не указан"}</small></p>
      <div className="doc-actions"><PendingSubmitButton className="primary" pendingText="Разносим…">Разнести на этого покупателя</PendingSubmitButton>
        <button type="button" className="ghost" onClick={() => setChosen(null)}>Другой покупатель</button></div>
    </form> : <div className="bank-find">
      <input type="search" className="todo-find" value={query} onChange={event => setQuery(event.target.value)} aria-label="Найти покупателя" placeholder="Название или БИН покупателя" autoComplete="off"/>
      {!query.trim() && same.length > 1 && <p className="form-help">Этот БИН указан в {same.length} карточках. Выберите нужную, а лишний БИН потом уберите.</p>}
      {found.length > 0 && <ul>{found.slice(0, CUSTOMERS_SHOWN).map(item => <li key={item.id}><button type="button" onClick={() => setChosen(item.id)}>{item.name}<small>{item.bin ? `БИН ${item.bin}` : "БИН не указан"}</small></button></li>)}</ul>}
      {found.length > CUSTOMERS_SHOWN && <p className="form-help">Ещё {found.length - CUSTOMERS_SHOWN}: уточните название.</p>}
      {query.trim() && !found.length && <p className="form-help">Такого покупателя нет. Добавьте карточку в разделе <Link href="/counterparties" prefetch={false}>«Покупатели»</Link>.</p>}
    </div>}
    <details className="docs-collapse"><summary>Это не оплата покупателя</summary>
      <form action={resolveBankLineAction} className="bank-other" onReset={keepEntered}>{at}<input type="hidden" name="action" value="ignore"/>
        <label>Что это за деньги<input name="note" required maxLength={500} placeholder="Например: перевод со своего счёта"/></label>
        <PendingSubmitButton className="secondary" pendingText="Сохраняем…">Отметить</PendingSubmitButton></form></details>
  </>;
}

/** What a payment out pays for: a payment already entered, an open expense of the recipient, an advance or none of these. */
function Outgoing({ line, at }: { line: OutgoingLine; at: ReactNode }) {
  const pays = line.candidates.findIndex(candidate => candidate.fits);
  const none = !line.existing.length && !line.candidates.length;
  return <>
    <h3>Что оплатили?</h3>
    {!line.payee && <p className="doc-finding"><span>{line.payee_ambiguous ? "Несколько контрагентов с этим БИН: оставьте БИН в одной карточке."
      : "Получателя с этим БИН нет в справочнике. Укажите БИН в карточке контрагента, и расходы появятся здесь."}</span></p>}
    {line.payee && none && <p className="form-help">Открытых расходов этого получателя нет. Внесите платёж как аванс: он зачтётся, когда появится расход.</p>}
    {!none && <ul className="bank-options">
      {line.existing.map((payment, index) => <li key={payment.id}><form action={linkBankLineToPayment}>{at}<input type="hidden" name="payment_id" value={payment.id}/>
        <span><b>Уже внесена {payment.kind === "advance" ? "предоплата" : "оплата"} {money(payment.amount, line.currency)}</b><small>от {dayText(payment.paid_on)}{payment.note ? ` · ${payment.note}` : ""}. Вторая оплата не создаётся</small></span>
        <PendingSubmitButton className={index ? "secondary compact" : "primary compact"} pendingText="…">Связать</PendingSubmitButton></form></li>)}
      {line.candidates.map((candidate, index) => <li key={candidate.expense_id}><form action={payExpenseFromBankLine}>{at}<input type="hidden" name="expense_id" value={candidate.expense_id}/>
        <span><b>{expenseTypeLabel[candidate.type] ?? candidate.type}, осталось оплатить {money(candidate.remaining, line.currency)}</b>
          <small>{[candidate.document_number && `счёт № ${candidate.document_number}${candidate.document_date ? ` от ${dayText(candidate.document_date)}` : ""}`,
            candidate.shipment && `поставка ${candidate.shipment}`, Number(candidate.amount) !== Number(candidate.remaining) && `всего ${money(candidate.amount)}`, candidate.notes].filter(Boolean).join(" · ")}</small>
          <small className={candidate.fits ? "bank-why" : "warning-text"}>{candidateReason(candidate)}</small></span>
        {candidate.fits && <PendingSubmitButton className={!line.existing.length && index === pays ? "primary compact" : "secondary compact"} pendingText="…">Внести оплату</PendingSubmitButton>}</form></li>)}
    </ul>}
    {line.payee && <details className="docs-collapse" open={none || undefined}><summary>Внести как аванс</summary>
      <form action={advanceFromBankLine} className="bank-other" onReset={keepEntered}>{at}
        <label>За что<select name="advance_for" required defaultValue=""><option value="" disabled>Выберите</option><option value="services">Услуги</option><option value="goods">Товар</option></select></label>
        <PendingSubmitButton className="secondary" pendingText="Сохраняем…">Внести как аванс</PendingSubmitButton></form></details>}
    <details className="docs-collapse" open={(!line.payee && none) || undefined}><summary>Это не расход из Nexus</summary>
      <form action={ignoreBankLine} className="bank-other" onReset={keepEntered}>{at}
        <label>Что это за списание<select name="category" required defaultValue=""><option value="" disabled>Выберите</option>{Object.entries(OUTGOING_CATEGORIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Примечание<input name="note" maxLength={500} placeholder="Для «Другое» обязательно"/></label>
        <PendingSubmitButton className="secondary" pendingText="Сохраняем…">Отметить</PendingSubmitButton></form></details>
  </>;
}

function DecidedIncoming({ line, at, can }: { line: IncomingLine; at: ReactNode; can: boolean }) {
  return <><h3>Решение</h3>
    {line.status === "matched" ? <p>Разнесён на {line.customer ? <Link href={`/finance/receivables/${line.customer.id}`} prefetch={false}>{line.customer.name}</Link> : "—"}{MATCHED_HOW[line.how ?? ""] ? ` ${MATCHED_HOW[line.how ?? ""]}` : ""}
      {line.sale && <>, заказ <Link href={`/sales/${line.sale.id}?tab=payment`} prefetch={false}>{line.sale.number}</Link></>}.</p> : <p>Не покупатель{line.note ? `: ${line.note}` : ""}.</p>}
    {can && <form action={resolveBankLineAction}>{at}<input type="hidden" name="action" value="reset"/><PendingSubmitButton className="ghost" pendingText="Возвращаем…">Отменить решение</PendingSubmitButton></form>}</>;
}

function DecidedOut({ line, at, can }: { line: DecidedOutgoing; at: ReactNode; can: boolean }) {
  return <><h3>Решение</h3>
    <p>{decision(decidedOutgoing(line))}.</p>
    {line.status === "paid" ? <p className="form-help">Внесённую оплату отсюда не отменяют. Ошибку исправьте возвратом в <Link href="/finance/payables" prefetch={false}>«Кредиторке»</Link>.</p>
      : can && <form action={resetBankLine}>{at}<PendingSubmitButton className="ghost" pendingText="Возвращаем…">Отменить решение</PendingSubmitButton></form>}</>;
}

/** The bank as one list of payments and a card beside it: a decision opens the next payment. On a phone the list and the
 *  card take turns. What is open is in the address, so a link can be sent and Back returns. */
export function BankPayments({ incoming, outgoing, decided, decidedOut, customers, canManage, canPay, notes }: {
  incoming: IncomingLine[]; outgoing: OutgoingLine[]; decided: IncomingLine[]; decidedOut: DecidedOutgoing[]; customers: Customer[]; canManage: boolean; canPay: boolean;
  /** Said under the list when not everything is on the page. */ notes: Partial<Record<"wait" | "done", string>>;
}) {
  const address = useSearchParams();
  const view = bankView(address.get("view")), asked = address.get("line"), success = address.get("success"), error = address.get("error");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(LIST_STEP);
  const card = useRef<HTMLElement>(null);
  const waiting = useMemo(() => byDay([...incoming.map(incomingPayment), ...outgoing.map(outgoingPayment)]), [incoming, outgoing]);
  const done = useMemo(() => byDay([...decided.map(incomingPayment), ...decidedOut.map(decidedOutgoing)]), [decided, decidedOut]);
  const all = useMemo(() => [...waiting, ...done], [waiting, done]);
  const searching = query.trim() !== "";
  const rows = view || searching ? findInList(all, { query, filter: view }) : waiting;
  const opened = asked ? all.find(row => row.id === asked) ?? null : null;
  const current: BankPayment | null = opened ?? rows[0] ?? null;
  const shown = rows.slice(0, Math.max(limit, rows.findIndex(row => row.id === current?.id) + 1));
  const next = current && nextPayment(rows.filter(row => row.kind === "in" || row.kind === "out"), current.id);
  // The button that was pressed is gone with its payment, and on a phone the list is hidden: the keyboard and a screen
  // reader go on from the card, its top is on the screen, and «Все платежи» returns to the row the card was opened from.
  const answered = success ?? error;
  const list = useRef<HTMLUListElement>(null), last = useRef<string | null>(null);
  useEffect(() => {
    const at = document.activeElement, sheet = card.current;
    if (asked && sheet) {
      if (answered || !(at instanceof HTMLElement) || at === document.body || at.offsetParent === null) sheet.focus({ preventScroll: true });
      const { top } = sheet.getBoundingClientRect();
      if (top < 0 || top > window.innerHeight / 2) sheet.scrollIntoView({ block: "start", behavior: "instant" });
    } else if (last.current && sheet?.offsetParent === null) {
      [...list.current?.querySelectorAll<HTMLElement>("[data-line]") ?? []].find(row => row.dataset.line === last.current)?.scrollIntoView({ block: "center", behavior: "instant" });
    }
    last.current = asked;
  }, [answered, asked]);

  const move = (at: { view: BankView | null; line: string | null }, back = false) => window.history[back ? "pushState" : "replaceState"](null, "", bankHref(at));
  const at = current && <><input type="hidden" name="line_id" value={current.id}/>{next && <input type="hidden" name="at_next" value={next}/>}{view && <input type="hidden" name="at_view" value={view}/>}</>;
  const chips = BANK_VIEWS.map(item => ({ ...item, count: all.filter(row => row.keys?.includes(item.code)).length })).filter(item => item.count > 0 || item.code === view);
  const note = view === "done" ? notes.done : notes.wait;

  return <div className="todo-docs bank-list">
    {success && <div className="login-success admin-message" role="status">{success}</div>}
    {error && <div className="login-error admin-message" role="alert">{error}</div>}
    {all.length > 0 && <div className="list-tools bank-hide">
      <input type="search" className="todo-find" value={query} onChange={event => { setQuery(event.target.value); if (asked) move({ view, line: null }); }} aria-label="Найти платёж" placeholder="Название, БИН, сумма или назначение" autoComplete="off"/>
      {chips.map(item => <button type="button" className="list-chip" key={item.code} aria-pressed={view === item.code} onClick={() => move({ view: view === item.code ? null : item.code, line: null })}>{item.label}: {item.count.toLocaleString("ru-RU")}</button>)}
    </div>}
    {all.length > 0 && <p className="journal-found bank-hide" role="status">
      <span>{searching ? rows.length ? `Найдено: ${payments(rows.length)}` : `По запросу «${query.trim()}» ничего не найдено` : view === "done" ? "Последние решения" : rows.length ? `Осталось разобрать: ${payments(rows.length)}` : "Здесь всё разобрано"}</span>
      {(searching || view) && <button type="button" className="text-button" onClick={() => { setQuery(""); move({ view: null, line: null }); }}>Показать всё, что осталось</button>}
    </p>}
    {!waiting.length && !view && !searching && <p className="todo-done">{done.length ? "✓ Все платежи разобраны" : "Платежей пока нет. Загрузите выписку банка."}</p>}
    {current && <div className="bank-pair" data-opened={opened ? "" : undefined}>
      <div className="bank-side"><ul className="todo-list" ref={list}>{shown.map(row => <li key={row.id}>
        <Link className="bank-row" data-line={row.id} href={bankHref({ view, line: row.id })} prefetch={false} scroll={false} aria-current={row.id === current.id ? "true" : undefined}
          onClick={event => { if (plainClick(event)) { event.preventDefault(); move({ view, line: row.id }, !asked); } }}>
          <span><strong>{row.name}</strong><small>{dayText(row.day)} · {decision(row) ?? (row.kind === "in" || row.kind === "out" ? row.line.purpose : null) ?? "без назначения"}</small></span><b className={row.kind.startsWith("in") ? "bank-in" : undefined}>{row.sum}</b></Link></li>)}</ul>
        {rows.length > shown.length && <button type="button" className="ghost" onClick={() => setLimit(shown.length + LIST_STEP)}>Показать ещё {Math.min(LIST_STEP, rows.length - shown.length)}</button>}
        {note && <p className="form-help">{note}</p>}</div>
      <section className="bank-card doc-side" ref={card} tabIndex={-1} aria-label={`${current.name}, ${current.sum}`} key={current.id}>
        <button type="button" className="text-button bank-back" onClick={() => move({ view, line: null })}>← Все платежи</button>
        <header><h2>{current.sum}</h2><p>{current.name}</p></header>
        <Facts rows={current.kind === "out" ? [["Дата", dayText(current.day)], ["Назначение", current.line.purpose ?? "не указано"], ["Получатель в Nexus", current.line.payee?.name], ["БИН/ИИН", current.line.recipient_bin ?? "не указан"], ["Платёжка", `№ ${current.line.doc_number}${current.line.knp ? `, КНП ${current.line.knp}` : ""}`]]
          : current.kind === "out-done" ? [["Дата", dayText(current.day)], ["Платёжка", `№ ${current.line.number}`]]
          : [["Дата", dayText(current.day)], ["Назначение", current.line.purpose ?? "не указано"], ["БИН", current.line.bin ?? "не указан"], ["Платёжка", current.line.number && `№ ${current.line.number}`]]}/>
        {current.kind === "in" ? canManage ? <Incoming line={current.line} at={at} customers={customers} decided={decided}/> : <p className="form-help">Разносит поступления сотрудник, который ведёт дебиторку.</p>
          : current.kind === "out" ? canPay ? <Outgoing line={current.line} at={at}/> : <p className="form-help">Разносит списания сотрудник с правом оплаты.</p>
          : current.kind === "in-done" ? <DecidedIncoming line={current.line} at={at} can={canManage}/> : <DecidedOut line={current.line} at={at} can={canPay}/>}
      </section>
    </div>}
  </div>;
}
