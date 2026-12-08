import { PendingSubmitButton } from "@/components/pending-submit-button";
import { advanceFromBankLine, ignoreBankLine, linkBankLineToPayment, payExpenseFromBankLine, resetBankLine } from "@/app/finance/bank/actions";
import { OUTGOING_CATEGORIES, OUTGOING_STATUS, candidateReason, type OutgoingLine } from "@/lib/finance/bank-outgoing";
import { expenseTypeLabel } from "@/lib/finance/payables";
import { money } from "@/lib/finance/receivables";

const day = (value: string | null | undefined) => value ? value.slice(0, 10).split("-").reverse().join(".") : "—";
export type ResolvedOutgoing = {
  id: string; posting_date: string; amount: number; recipient_name: string | null; doc_number: string; status: string; category: string | null;
  note: string | null; linked_existing: boolean; currency: { code: string } | { code: string }[] | null;
};

// Payments out of bank statements (202612071100): each waits for a person with the right to pay. Nexus proposes a
// payment already entered by hand (to link), then the open expenses of the recipient; nothing is paid without a click.
export function BankOutgoingSection({ lines, resolved, canPay, error }: { lines: OutgoingLine[]; resolved: ResolvedOutgoing[]; canPay: boolean; error: boolean }) {
  const code = (value: ResolvedOutgoing["currency"]) => (Array.isArray(value) ? value[0] : value)?.code;
  return <>
    <section className="panel admin-section" id="outgoing"><div className="panel-heading"><div><p className="eyebrow">Требуют решения</p><h2>Списания</h2></div><span className="page-count">{lines.length}</span></div>
      <p className="form-help">Списания из выписок: получатель найден по БИН, расход предложен по номеру счёта или акта в назначении и по сумме. Если оплата уже внесена вручную в «Кредиторке», свяжите списание с ней — вторая оплата не создаётся. Оплата вносится датой списания со счёта и только после вашего подтверждения. Платёж за несколько счетов или до появления расхода вносите как аванс и зачитывайте в «Кредиторке».</p>
      {error && <div className="setup-notice">Списания недоступны: нужна миграция <strong>202612071100_bank_outgoing.sql</strong>.</div>}
      <div className="reference-list">{lines.map(line => <article className="reference-row reference-row-stack bank-line" key={line.id}>
        <div><strong>{day(line.posting_date)} · {money(line.amount, line.currency)} · {line.recipient_name ?? "получатель не указан"}</strong>
          <small>{line.recipient_bin ? `БИН/ИИН ${line.recipient_bin}` : "БИН не указан"} · п/п № {line.doc_number}{line.knp ? ` · КНП ${line.knp}` : ""} · {line.purpose ?? "без назначения"}</small>
          <small>{line.payee ? `Получатель в Nexus: ${line.payee.name}` : line.payee_ambiguous
            ? "Несколько контрагентов с этим БИН: оставьте БИН в одной карточке"
            : "Получателя с этим БИН нет в справочнике: укажите БИН в карточке контрагента, и расходы появятся здесь"}</small></div>
        {canPay && <div className="bank-out-options">
          {line.existing.map(payment => <form key={payment.id} action={linkBankLineToPayment} className="bank-out-option">
            <input type="hidden" name="line_id" value={line.id}/><input type="hidden" name="payment_id" value={payment.id}/>
            <span>Уже внесена {payment.kind === "advance" ? "предоплата" : "оплата"} {money(payment.amount, line.currency)} от {day(payment.paid_on)}{payment.note ? ` · ${payment.note}` : ""}</span>
            <PendingSubmitButton className="primary compact" pendingText="…">Связать</PendingSubmitButton></form>)}
          {line.candidates.map(candidate => <form key={candidate.expense_id} action={payExpenseFromBankLine} className="bank-out-option">
            <input type="hidden" name="line_id" value={line.id}/><input type="hidden" name="expense_id" value={candidate.expense_id}/>
            <span>{expenseTypeLabel[candidate.type] ?? candidate.type} {money(candidate.amount, line.currency)}, остаток {money(candidate.remaining)}
              {candidate.document_number ? ` · счёт № ${candidate.document_number}${candidate.document_date ? ` от ${day(candidate.document_date)}` : ""}` : ""}
              {candidate.shipment ? ` · поставка ${candidate.shipment}` : ""}{candidate.notes ? ` · ${candidate.notes}` : ""}
              <small>{candidateReason(candidate)}</small></span>
            {candidate.fits && <PendingSubmitButton className={line.existing.length ? "secondary compact" : "primary compact"} pendingText="…">Внести оплату</PendingSubmitButton>}</form>)}
          {line.payee && <form action={advanceFromBankLine} className="inline-form">
            <input type="hidden" name="line_id" value={line.id}/>
            <select name="advance_for" required defaultValue="" aria-label="За что аванс"><option value="" disabled>Аванс за…</option><option value="services">услуги</option><option value="goods">товар</option></select>
            <PendingSubmitButton className="secondary compact" pendingText="…">Внести как аванс</PendingSubmitButton></form>}
          <form action={ignoreBankLine} className="inline-form">
            <input type="hidden" name="line_id" value={line.id}/>
            <select name="category" required defaultValue="" aria-label="Что это за списание"><option value="" disabled>Не расход Nexus…</option>
              {Object.entries(OUTGOING_CATEGORIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
            <input name="note" maxLength={500} placeholder="Примечание (для «Другое» — обязательно)" aria-label="Примечание"/>
            <PendingSubmitButton className="ghost compact" pendingText="…">Отметить</PendingSubmitButton></form>
        </div>}
      </article>)}{!lines.length && !error && <p className="empty-state">Неразнесённых списаний нет.</p>}</div>
    </section>
    {resolved.length > 0 && <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Последние решения</p><h2>Разнесённые списания</h2></div></div>
      <div className="reference-list">{resolved.map(line => <article className="reference-row" key={line.id}>
        <div><strong>{day(line.posting_date)} · {money(line.amount, code(line.currency))} · {line.recipient_name ?? "—"}</strong>
          <small>п/п № {line.doc_number} · {line.status === "paid" ? (line.linked_existing ? "связано с внесённой оплатой" : OUTGOING_STATUS.paid)
            : `${OUTGOING_CATEGORIES[line.category ?? ""] ?? OUTGOING_STATUS[line.status] ?? line.status}${line.note ? `: ${line.note}` : ""}`}</small></div>
        {canPay && line.status === "ignored" && <form action={resetBankLine}><input type="hidden" name="line_id" value={line.id}/><PendingSubmitButton className="ghost compact" pendingText="…">Снять отметку</PendingSubmitButton></form>}
      </article>)}</div>
    </section>}
  </>;
}
