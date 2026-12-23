import Link from "next/link";
import { EnteredForm } from "@/components/entered-form";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { PlanLineForm, type PlanProduct } from "@/components/replenishment/plan-line-form";
import { inPacks, ownComment, packsText, piecesText, PLAN_STEPS, planLineFacts, planStages, planState, planStep, productsText, type Plan, type PlanLine } from "@/lib/replenishment/purchase-plans";
import { plural } from "@/lib/documents/todo-list";
import { dayText } from "@/lib/ui/format";

type Action = (data: FormData) => void | Promise<void>;
type Choice = { id: string; label: string };
export type PlanCardActions = { save: Action; remove: Action; submit: Action; review: Action; approve: Action; version: Action; archive: Action; order: Action };
export type ShipmentChoices = { routes: readonly Choice[]; currencies: readonly Choice[]; warehouses: readonly Choice[]; people: readonly Choice[] };

function Facts({ line, fromOrder, pen }: { line: PlanLine; fromOrder: boolean; pen?: boolean }) {
  const { have, need, uncounted, unknownStock, short, difference } = planLineFacts(line, fromOrder), packs = packsText(line);
  const stock = [`на складах ${line.stock.toLocaleString("ru-RU")}`, `в пути ${line.transit.toLocaleString("ru-RU")}`, line.reserved > 0 && `в резерве ${line.reserved.toLocaleString("ru-RU")}`, line.expiring > 0 && `не успеет продаться ${line.expiring.toLocaleString("ru-RU")}`].filter(Boolean).join(", ");
  return <span className="plan-line">
    <span className="plan-goods"><b>{line.sku}</b> {line.name}{line.orderDate && <small>заказать до {dayText(line.orderDate)}</small>}{ownComment(line.comment) && <small>{ownComment(line.comment)}</small>}</span>
    <span><i>Есть и придёт</i><b>{unknownStock ? "не указано" : piecesText(have)}</b>{!unknownStock && <small>{stock}</small>}</span>
    <span><i>Нужно на период</i>{uncounted ? <><b>—</b><small className="warning-text">{fromOrder ? "нет в расчёте заказа" : "нет в прогнозе"}</small></>
      : <><b>{piecesText(need)}</b><small>{line.safety > 0 ? `в т. ч. страховой запас ${line.safety.toLocaleString("ru-RU")}` : "без страхового запаса"}</small>{short !== null && <small>{short ? `не хватает ${short.toLocaleString("ru-RU")}` : "хватает"}</small>}</>}</span>
    <span className="plan-order"><i>Заказываем</i><b>{piecesText(line.ordered)}</b>{packs && <small>{packs}</small>}
      {difference !== 0 && <small className="warning-text">на {inPacks(Math.abs(difference), line)} {difference > 0 ? "больше" : "меньше"} рекомендации</small>}</span>
    {pen && <span className="review-pen" title="Изменить количество"><span aria-hidden="true">✎</span><span className="sr-only">Изменить: {line.sku}</span></span>}
  </span>;
}

/** A plan on the right: where it stands, its products — what there is, what is needed, what is ordered — and one next step
 *  for the one whose turn it is. */
export function PlanCard({ plan, lines, products, choices, userId, permissions, actions }: {
  plan: Plan; /** null — the viewer sees the register only. */ lines: readonly PlanLine[] | null; products: readonly PlanProduct[]; choices: ShipmentChoices; userId: string; permissions: ReadonlySet<string>; actions: PlanCardActions;
}) {
  const step = planStep(plan), mine = step !== null && permissions.has(PLAN_STEPS[step].right), stages = planStages(plan);
  const edit = step === "submit" && mine, goods = lines ?? [];
  const here = <input type="hidden" name="p_plan_id" value={plan.id}/>;
  const total = goods.reduce((sum, line) => sum + line.ordered, 0), changed = goods.filter(line => planLineFacts(line, plan.fromOrder).difference !== 0).length;
  const shipment = goods.find(line => line.shipmentId)?.shipmentId, free = products.filter(product => !goods.some(line => line.productId === product.id));
  const canReturn = plan.status === "in_review" && permissions.has("purchase_plans.review");
  const canVersion = ["approved", "ordered", "superseded"].includes(plan.status) && permissions.has("purchase_plans.create");
  const canArchive = ["draft", "in_review", "superseded"].includes(plan.status) && (permissions.has("purchase_plans.archive") || (plan.status === "draft" && plan.createdBy === userId));
  const press = (action: Action, label: string, className: string, disabled = false) => <form action={action}>{here}<PendingSubmitButton className={className} disabled={disabled} pendingText="Сохраняем…">{label}</PendingSubmitButton></form>;
  const select = (label: string, name: string, items: readonly Choice[], value = "") => <label>{label}<select name={name} required defaultValue={value}><option value="" disabled>Выберите</option>{items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>;

  return <div className="doc-side plan-card">
    {stages ? <ol className="plan-steps">{stages.map(stage => <li key={stage.label} className={`plan-${stage.at}`} aria-current={stage.at === "now" ? "step" : undefined}><span aria-hidden="true">{stage.at === "done" ? "✓" : ""}</span><b>{stage.label}</b>{stage.day && <small>{dayText(stage.day)}</small>}</li>)}</ol>
      : <p className="setup-notice">{planState(plan)}</p>}
    {plan.comment && <p className="setup-notice">{plan.status === "draft" ? "Вернули в черновик" : "Комментарий логистики"}: {plan.comment}</p>}
    {shipment && <p><Link className="secondary button-link" href={`/shipments/${shipment}`} prefetch={false}>Открыть поставку</Link></p>}

    {step === "order" && mine && lines && <section className="bank-answer"><h3>Создать поставку</h3>
      <EnteredForm action={actions.order} className="doc-form">{here}
        {select("Маршрут", "p_route_id", choices.routes)}{select("Склад назначения", "p_warehouse_id", choices.warehouses)}{select("Валюта", "p_currency_id", choices.currencies)}{select("Ответственный", "p_responsible_user_id", choices.people, choices.people.some(person => person.id === userId) ? userId : "")}
        <label>Готовность, план<input name="p_planned_ready_date" type="date"/></label><label>Прибытие, план<input name="p_planned_arrival_date" type="date"/></label>
        <PendingSubmitButton className="primary" pendingText="Создаём…">Создать поставку</PendingSubmitButton>
      </EnteredForm></section>}

    {lines === null ? <p className="form-help">Товары и количества плана видят сотрудники с правом «Планы закупок: детализация».</p> : <section aria-label="Товары плана">
      <p className="plan-total"><b>{goods.length ? `${productsText(goods.length)}, ${piecesText(total)}` : "Товаров пока нет"}</b>
        {changed > 0 && <small className="warning-text">У {changed} {plural(changed, "товара", "товаров", "товаров")} количество отличается от рекомендации</small>}
        {goods.length > 0 && <small>Остатки и спрос — на день создания плана. Сейчас: <Link href="/replenishment/stock" prefetch={false}>«Хватит ли товара»</Link></small>}</p>
      {goods.length > 0 && <div className="plan-lines">
        <p className="plan-head" aria-hidden="true"><span>Товар</span><span>Есть и придёт</span><span>Нужно на период</span><span>Заказываем</span></p>
        {goods.map(line => edit
          // A saved line remounts: its form closes and the next one starts from the new numbers.
          ? <details className="price-line" name="plan-line" key={[line.id, line.ordered, line.pack, line.unit, line.suggested, line.stock, line.transit, line.reserved, line.safety, line.expiring, line.orderDate, line.comment].join("|")}>
            <summary><Facts line={line} fromOrder={plan.fromOrder} pen/></summary>
            <PlanLineForm planId={plan.id} line={line} products={products} action={actions.save}/>
            <form action={actions.remove}>{here}<input type="hidden" name="p_line_id" value={line.id}/><PendingSubmitButton className="text-button danger-text" pendingText="Убираем…">Убрать из плана</PendingSubmitButton></form>
          </details>
          : <div className="price-line" key={line.id}><Facts line={line} fromOrder={plan.fromOrder}/></div>)}
      </div>}
      {edit && (free.length ? <details className="docs-collapse plan-add" key={goods.length} open={!goods.length}><summary>Добавить товар</summary><PlanLineForm planId={plan.id} products={free} action={actions.save}/></details>
        : <p className="form-help">{products.length ? "В плане уже все товары этого поставщика." : "У поставщика нет активных товаров: свяжите их с ним в карточке товара."}</p>)}
    </section>}

    {(canVersion || canArchive) && <details className="docs-collapse"><summary>Другие действия</summary><div className="plan-rare">
      {canVersion && press(actions.version, "Новая версия", "secondary compact")}{canArchive && press(actions.archive, "В архив", "secondary compact")}</div></details>}

    {step !== null && step !== "order" && <div className="plan-bar">
      {!mine ? <p className="form-help">{planState(plan)}. {step === "submit" ? "Отправить на проверку может логистика или директор." : step === "review" ? "Проверяет директор по логистике." : "Утверждает директор."}</p> : lines === null ? null
        : step === "submit" ? <>{press(actions.submit, "На логистическую проверку", "primary", !goods.length)}{!goods.length && <p className="form-help">Сначала добавьте хотя бы один товар.</p>}</>
        : step === "review" ? <EnteredForm action={actions.review} className="plan-review">{here}<input type="hidden" name="decision" value="approve"/>
          <label>Комментарий для директора<input name="comment" placeholder="необязательно"/></label><PendingSubmitButton className="primary" pendingText="Сохраняем…">Логистика проверила</PendingSubmitButton></EnteredForm>
        : press(actions.approve, "Утвердить план", "primary")}
      {canReturn && <details className="docs-collapse"><summary>Вернуть в черновик, чтобы изменить</summary><EnteredForm action={actions.review} className="plan-review">{here}<input type="hidden" name="decision" value="return"/>
        <label>Что исправить<input name="comment" required placeholder="Например: по печенью хватит 40 коробов"/></label><PendingSubmitButton className="secondary" pendingText="Возвращаем…">Вернуть в черновик</PendingSubmitButton></EnteredForm></details>}
    </div>}
    {step === "order" && !mine && <p className="form-help">{planState(plan)}. Создать её может логистика или директор.</p>}
  </div>;
}
