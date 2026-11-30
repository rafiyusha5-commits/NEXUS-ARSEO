import { PendingSubmitButton } from "@/components/pending-submit-button";
import { WorkflowHelp } from "@/components/workflow-help";
import { linkedDocuments, LinkedDocuments } from "@/components/documents/linked-documents";
import { DocumentActions } from "@/components/documents/document-actions";
import { loadDocumentActions } from "@/lib/documents/load-actions";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { OperationTabs } from "@/components/operation-tabs";
import { Fold, KeyFigures } from "@/components/fold";
import { FoldControls } from "@/components/fold-controls";
import { foldOpen } from "@/lib/ui/folds";
import { foldState } from "@/lib/ui/folds-server";
import { requirePageUser } from "@/lib/auth/access";
import { addCounterpartyContact, addCounterpartyContract } from "../actions";
import { CustomerPriceConditions, type CustomerPriceConditionsData } from "@/components/sales/customer-price-conditions";
import { CustomerMargins, type CustomerMarginsData } from "@/components/sales/batch-margins";

function one<T>(value: T | T[] | null | undefined) { return Array.isArray(value) ? value[0] : value ?? undefined; }
function localName(value: unknown) { if (!value || typeof value !== "object") return "—"; const row = value as Record<string, unknown>; return String(row.ru ?? row.en ?? "—"); }
function date(value: string | null | undefined) { return value ? new Intl.DateTimeFormat("ru-RU").format(new Date(value)) : "—"; }
function dateTime(value: string) { return new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }

const roleNames: Record<string, string> = { customer: "Покупатель", manufacturer: "Завод-изготовитель", supplier: "Поставщик", carrier: "Перевозчик", broker: "Таможенный брокер", printing_house: "Типография", other: "Прочий партнёр" };
const statusNames: Record<string, string> = { active: "Активен", on_hold: "Приостановлен", archived: "Архив" };
const contractTypes: Record<string, string> = { supply: "Поставка", sale: "Продажа", service: "Услуги", agency: "Агентский", nda: "Конфиденциальность", other: "Другой" };
const contractStatuses: Record<string, string> = { draft: "Черновик", active: "Действует", expired: "Истёк", terminated: "Расторгнут" };
const termTypes: Record<string, string> = { price: "Цена", payment_terms: "Оплата", delivery_terms: "Поставка", min_remaining_shelf_life_pct: "Минимальный ОСГ", return_terms: "Возврат", promo_terms: "Промо", penalty: "Штрафы", other: "Другие условия" };
const saleStatuses: Record<string, string> = { draft: "Черновик", reserved: "Зарезервирован", confirmed: "Подтверждён", shipped: "Отгружен", cancelled: "Отменён" };
const shipmentStatuses: Record<string, string> = { planning: "Планирование", in_production: "У производителя", preparing_transport: "Подготовка перевозки", in_transit: "В пути", customs: "Таможня", receiving: "Приёмка", sales: "Реализация", closed: "Закрыта", on_hold: "Приостановлена", cancelled: "Отменена" };
const productStatuses: Record<string, string> = { draft: "Черновик", active: "Активен", discontinued: "Снят с продажи", archived: "Архив" };
const cardStatuses: Record<string, string> = { draft: "Черновик", submitted: "Отправлена", approved_by_customer: "Согласована", rejected_by_customer: "Отклонена", cancelled: "Отменена", superseded: "Заменена новой версией" };

export default async function CounterpartyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; error?: string; success?: string }> }) {
  const { id } = await params;
  const notices = await searchParams;
  const { profile, roles, supabase, permissions: permissions } = await requirePageUser(["customers.create", "suppliers.create", "prices.purchase.view", "inventory.view"] as const);
  const { data: party } = await supabase.from("counterparties").select("*,default_currency:currencies!counterparties_default_currency_id_fkey(code)").eq("id", id).maybeSingle();
  if (!party) notFound();

  const [{ data: contacts }, { data: contracts }, { data: supplierProducts }, { data: shipments }, { data: sales }, { data: cards }, { data: links }, { data: templates }, { data: currencies }] = await Promise.all([
    supabase.from("counterparties_contacts").select("*").eq("counterparty_id", id).is("archived_at", null).order("is_primary", { ascending: false }).order("full_name"),
    supabase.from("contracts").select("*,currency:currencies(code),terms:contract_terms(*,product:products(internal_sku,name))").eq("counterparty_id", id).is("archived_at", null).order("created_at", { ascending: false }),
    supabase.from("product_suppliers").select("status,product:products(id,internal_sku,name,brand,category,status,identifiers:product_identifiers(identifier_type,value,counterparty_id))").eq("supplier_id",id),
    supabase.from("shipments").select("id,shipment_number,type,status,planned_ready_date,planned_arrival_date,supplier_id,customer_id").or(`supplier_id.eq.${id},customer_id.eq.${id}`).order("created_at", { ascending: false }).limit(100),
    supabase.from("sales").select("id,sale_number,status,sale_date,planned_shipment_date,currency:currencies(code),items:sale_items(product:products(id,internal_sku,name,brand,category,status))").eq("customer_id", id).order("created_at", { ascending: false }).limit(100),
    supabase.from("product_listing_cards").select("id,card_number,card_type,title,status,effective_date,created_at,items:product_listing_card_items(product:products(id,internal_sku,name,brand,category,status))").eq("counterparty_id", id).eq("card_type", "output").order("created_at", { ascending: false }),
    supabase.from("document_links").select("document_id,entity_type").eq("entity_id", id).in("entity_type", ["customer", "supplier"]).is("removed_at", null),
    supabase.from("document_templates").select("id,name,flow_direction,status,is_active,type:document_types(name_ru)").eq("counterparty_id", id).order("name"),
    supabase.from("currencies").select("id,code").eq("is_active", true).order("code"),
  ]);

  const documentIds = [...new Set((links ?? []).map((link) => link.document_id))];
  const { data: documents } = documentIds.length ? await supabase.from("documents").select("id,title,document_number,status,document_date,valid_until,type:document_types(name_ru)").in("id", documentIds).is("archived_at", null).order("created_at", { ascending: false }) : { data: [] };
  const productMap = new Map<string, { id: string; internal_sku: string; name: unknown; brand: string | null; category: string; status: string; supplierArticle?: string }>();
  for (const link of supplierProducts ?? []) { const product = one(link.product); if (product) { const identifiers = "identifiers" in product && Array.isArray(product.identifiers) ? product.identifiers : []; const supplierArticle=identifiers.find((item: {identifier_type:string;counterparty_id:string})=>item.identifier_type==="supplier_sku"&&item.counterparty_id===id)?.value; productMap.set(product.id,{...product,supplierArticle}); } }
  for (const card of cards ?? []) for (const item of card.items ?? []) { const product = one(item.product); if (product && !productMap.has(product.id)) productMap.set(product.id, product); }
  for (const sale of sales ?? []) for (const item of sale.items ?? []) { const product = one(item.product); if (product && !productMap.has(product.id)) productMap.set(product.id, product); }
  const products = [...productMap.values()].sort((left, right) => left.internal_sku.localeCompare(right.internal_sku, "ru"));
  const defaultCurrency = one(party.default_currency);
  const isCustomer = party.roles.includes("customer");
  const isSupplier = party.roles.some((role: string) => ["manufacturer", "supplier", "carrier", "broker", "printing_house", "other"].includes(role));
  const canMaintain = (isCustomer && permissions["customers.create"]) || (isSupplier && permissions["suppliers.create"]);
  const activeContracts = (contracts ?? []).filter((contract) => contract.status === "active").length;
  const history = [
    { at: party.created_at as string, title: "Контрагент добавлен", detail: party.legal_name as string },
    ...(party.updated_at !== party.created_at ? [{ at: party.updated_at as string, title: "Карточка обновлена", detail: statusNames[party.status] ?? party.status }] : []),
    ...(contacts ?? []).map((contact) => ({ at: contact.created_at as string, title: `Добавлен контакт: ${contact.full_name}`, detail: contact.position || "Должность не указана" })),
    ...(contracts ?? []).map((contract) => ({ at: contract.created_at as string, title: `Добавлен договор №${contract.number}`, detail: contractTypes[contract.type] ?? contract.type })),
    ...(cards ?? []).map((card) => ({ at: card.created_at as string, title: `Создана карта ${card.card_number}`, detail: "Ввод товара в ассортимент покупателя" })),
  ].sort((left, right) => new Date(right.at).getTime() - new Date(left.at).getTime());

  const { data: priceConditions } = isCustomer ? await supabase.rpc("customer_price_conditions", { p_customer_id: id }) : { data: null };
  // Cost and margin only with purchase-price access, and only on the prices tab.
  const { data: customerMargins } = isCustomer && priceConditions && notices.tab === "prices" && permissions["prices.purchase.view"] && permissions["inventory.view"]
    ? await supabase.rpc("customer_margin_overview", { p_customer_id: id }) : { data: null };
  const contractFiles = await linkedDocuments(supabase, "contract", notices.tab === "contracts" ? (contracts ?? []).map(c => c.id) : []);
  // Design step 3: the key figures stay at the top on every tab; the organisation and the dossier fold with summaries,
  // open as this device left them; a held or archived counterparty is said above the tabs.
  const folds = await foldState();
  const documentActions = await loadDocumentActions(supabase, notices.tab === "documents" ? (documents ?? []).map(doc => doc.id) : []);
  return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active={party.roles.includes("customer")?"counterparties":"suppliers"}/><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">{party.roles.includes("customer")?"Карточка покупателя":"Карточка поставщика"}</p><h1>{party.short_name || party.legal_name}</h1></div><div className="topbar-actions"><span className={`status counterparty-${party.status}`}>{statusNames[party.status] ?? party.status}</span><Link className="ghost button-link" href={party.roles.includes("customer")?"/counterparties":"/suppliers"}>К справочнику</Link></div></header>
    <WorkflowHelp section="counterparties"/>
    {notices.error && <div className="login-error admin-message">{notices.error}</div>}{notices.success && <div className="login-success admin-message">{notices.success}</div>}
    <KeyFigures label="Ключевые цифры контрагента" items={[
      { label: "Роли", value: party.roles.map((role: string) => roleNames[role] ?? role).join(", "), note: party.country },
      { label: "Договоры", value: `${activeContracts} действующих`, note: `всего: ${contracts?.length ?? 0}` },
      { label: "Операции", value: String((shipments?.length ?? 0) + (sales?.length ?? 0)), note: `поставок ${shipments?.length ?? 0} · заказов ${sales?.length ?? 0}` },
      { label: "Товары", value: String(products.length), note: `карт ввода и вывода: ${cards?.length ?? 0}` },
      ...(isCustomer ? [{ label: "Минимальный ОСГ", value: party.min_remaining_shelf_life_pct == null ? "не задан" : `${party.min_remaining_shelf_life_pct}%`, note: "для резерва партий" }] : []),
    ]}/>
    {party.status !== "active" && <p className="fold-notice fold-notice-warning"><strong>Контрагент {party.status === "archived" ? "в архиве" : "приостановлен"}.</strong> Новые операции с ним не оформляются.</p>}
    <OperationTabs ariaLabel="Разделы карточки контрагента" activeTab={notices.tab} defaultTab="main" tools={notices.tab === "documents" ? <FoldControls/> : undefined} tabs={[
      { id: "main", label: "Основное" }, { id: "details", label: "Реквизиты" }, { id: "contacts", label: "Контакты", badge: contacts?.length ?? 0 },
      { id: "contracts", label: "Договоры", badge: contracts?.length ?? 0 }, ...(priceConditions ? [{ id: "prices", label: "Цены" }] : []), { id: "products", label: "Товары", badge: products.length },
      { id: "operations", label: "Операции", badge: (shipments?.length ?? 0) + (sales?.length ?? 0) }, { id: "documents", label: "Документы", badge: (documents?.length ?? 0) + (cards?.length ?? 0) },
      { id: "history", label: "История", badge: history.length },
    ]}>
      <>
        <Fold id="party.main" defaultOpen open={foldOpen(folds, "party.main", true)} eyebrow="Организация" title={party.legal_name}
          summary={[party.short_name, party.country, party.preferred_locale?.toUpperCase(), defaultCurrency?.code].filter(Boolean).join(" · ")}>
          <div className="operation-facts"><div><small>Короткое название</small><strong>{party.short_name || "—"}</strong></div><div><small>Страна</small><strong>{party.country}</strong></div><div><small>Рабочий язык</small><strong>{party.preferred_locale?.toUpperCase() || "—"}</strong></div><div><small>Валюта</small><strong>{defaultCurrency?.code || "—"}</strong></div></div>{party.notes && <p className="form-help">{party.notes}</p>}</Fold>
      </>
      <section className="panel admin-section"><p className="eyebrow">Юридические данные</p><h2>Реквизиты</h2><div className="operation-facts"><div><small>Юридическое название</small><strong>{party.legal_name}</strong></div><div><small>БИН / ИНН / VAT</small><strong>{party.tax_id || "—"}</strong></div><div><small>Регистрационный номер</small><strong>{party.registration_number || "—"}</strong></div><div><small>Сайт</small><strong>{party.website || "—"}</strong></div><div><small>Минимальный ОСГ</small><strong>{party.min_remaining_shelf_life_pct == null ? "Не задан" : `${party.min_remaining_shelf_life_pct}%`}</strong></div><div><small>Статус</small><strong>{statusNames[party.status] ?? party.status}</strong></div></div><p className="form-help">Банковские счета и адреса будут добавлены после согласования состава обязательных реквизитов.</p></section>
      <>
        {canMaintain && <details className="panel admin-section create-disclosure"><summary><span><small>Новая запись</small><strong>Добавить контакт</strong></span><b aria-hidden="true">+</b></summary><div className="create-disclosure-body"><form action={addCounterpartyContact} className="reference-form"><input type="hidden" name="counterparty_id" value={id}/><label>ФИО<input name="full_name" required/></label><label>Должность<input name="position"/></label><label>Телефон<input name="phone"/></label><label>WhatsApp<input name="whatsapp_phone"/></label><label>Электронная почта<input name="email" type="email"/></label><label className="check-label"><input name="is_primary" type="checkbox"/> Основной контакт</label><PendingSubmitButton pendingText="Выполняем…" className="primary" type="submit">Добавить</PendingSubmitButton></form></div></details>}
        <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Контактные лица</p><h2>Контакты</h2></div><span className="page-count">{contacts?.length ?? 0}</span></div><div className="reference-list">{contacts?.map((contact) => <article className="reference-row" key={contact.id}><div><strong>{contact.full_name}{contact.is_primary ? " · основной" : ""}</strong><small>{contact.position || "Должность не указана"}</small></div><div><strong>{contact.phone || contact.whatsapp_phone || "Телефон не указан"}</strong><small>{contact.email || "Почта не указана"}</small></div></article>)}{!contacts?.length && <p className="empty-state">Контактные лица пока не добавлены.</p>}</div></section>
      </>
      <>
        {canMaintain && <details className="panel admin-section create-disclosure"><summary><span><small>Новая запись</small><strong>Добавить договор</strong></span><b aria-hidden="true">+</b></summary><div className="create-disclosure-body"><form action={addCounterpartyContract} className="reference-form"><input type="hidden" name="counterparty_id" value={id}/><label>Номер<input name="number" required/></label><label>Тип<select name="type" defaultValue={isCustomer ? "sale" : "supply"}>{Object.entries(contractTypes).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label>Валюта<select name="currency_id" defaultValue=""><option value="">Не указана</option>{currencies?.map((item) => <option value={item.id} key={item.id}>{item.code}</option>)}</select></label><label>Дата подписания<input name="sign_date" type="date"/></label><label>Действует с<input name="valid_from" type="date"/></label><label>Действует до<input name="valid_to" type="date"/></label><label>Incoterms<input name="incoterms"/></label><label className="wide-field">Примечание<input name="notes"/></label><PendingSubmitButton pendingText="Выполняем…" className="primary" type="submit">Добавить</PendingSubmitButton></form></div></details>}
        <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Договорные отношения</p><h2>Договоры и условия</h2></div><span className="page-count">{contracts?.length ?? 0}</span></div><div className="reference-list">{contracts?.map((contract) => {const contractCurrency = one(contract.currency);return <article className="reference-row reference-row-stack" key={contract.id}><div><strong>№{contract.number} · {contractTypes[contract.type] ?? contract.type}</strong><small>{contractStatuses[contract.status] ?? contract.status} · {contractCurrency?.code || "валюта не указана"} · {contract.valid_from ? `с ${date(contract.valid_from)}` : "начало не указано"}{contract.valid_to ? ` до ${date(contract.valid_to)}` : ""}{contract.incoterms ? ` · ${contract.incoterms}` : ""}</small></div><LinkedDocuments entries={contractFiles.get(contract.id)}/>{contract.terms?.length > 0 && <div className="tag-list">{contract.terms.map((term: { id: string; term_type: string; value_text: string | null; value_numeric: number | null; product: unknown }) => <span className="reference-tag" key={term.id}>{termTypes[term.term_type] ?? term.term_type}: {term.value_text ?? term.value_numeric}{one(term.product as { internal_sku: string } | { internal_sku: string }[]) ? ` · ${one(term.product as { internal_sku: string } | { internal_sku: string }[])?.internal_sku}` : ""}</span>)}</div>}</article>;})}{!contracts?.length && <p className="empty-state">Договоры пока не добавлены.</p>}</div></section>
      </>
      {priceConditions && <><CustomerPriceConditions customerId={id} data={priceConditions as CustomerPriceConditionsData} currencies={currencies ?? []}/>{customerMargins && <CustomerMargins customerId={id} data={customerMargins as CustomerMarginsData}/>}</>}
      <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Ассортимент</p><h2>Товары контрагента</h2></div><div className="topbar-actions">{isSupplier && products.length > 0 && <a className="ghost button-link compact" href={`/counterparties/${id}/products/export`}>Скачать XLSX</a>}<span className="page-count">{products.length}</span></div></div><div className="reference-list">{products.map((product) => <article className="reference-row" key={product.id}><div><strong>{product.internal_sku} · {localName(product.name)}</strong><small>{product.brand || "Без бренда"} · {product.category || "Без категории"}</small></div><div className="tag-list">{product.supplierArticle && <span className="reference-tag">Арт. поставщика {product.supplierArticle}</span>}<span className="reference-tag">{productStatuses[product.status] ?? product.status}</span></div></article>)}{!products.length && <p className="empty-state">Связанных товаров пока нет.</p>}</div></section>
      <section className="counterparty-operation-grid"><section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Закупки и логистика</p><h2>Поставки</h2></div><span className="page-count">{shipments?.length ?? 0}</span></div><div className="reference-list">{shipments?.map((shipment) => <Link className="reference-row counterparty-row-link" href={`/shipments/${shipment.id}`} key={shipment.id}><div><strong>{shipment.shipment_number}</strong><small>{shipment.supplier_id === id ? "Поставщик" : "Покупатель"} · {shipment.type}</small></div><span className="reference-meta">{shipmentStatuses[shipment.status] ?? shipment.status} · {date(shipment.planned_arrival_date)}</span></Link>)}{!shipments?.length && <p className="empty-state">Поставок пока нет.</p>}</div></section><section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Продажи</p><h2>Заказы покупателя</h2></div><span className="page-count">{sales?.length ?? 0}</span></div><div className="reference-list">{sales?.map((sale) => <Link className="reference-row counterparty-row-link" href={`/sales/${sale.id}`} key={sale.id}><div><strong>{sale.sale_number}</strong><small>{date(sale.sale_date)} · отгрузка {date(sale.planned_shipment_date)}</small></div><span className="reference-meta">{saleStatuses[sale.status] ?? sale.status} · {one(sale.currency)?.code || "—"}</span></Link>)}{!sales?.length && <p className="empty-state">Заказов покупателя пока нет.</p>}</div></section></section>
      <>
        <Fold id="party.documents" defaultOpen open={foldOpen(folds, "party.documents", true)} eyebrow="Досье" title="Документы контрагента"
          summary={documents?.length ? `${documents.length} · ${[...new Set(documents.map(document => one(document.type)?.name_ru || "Документ"))].slice(0, 3).join(", ")}` : "связанных документов нет"}><div className="reference-list">{documents?.map((document) => <article className="reference-row document-reference" key={document.id}><div><strong>{document.title}</strong><small>{one(document.type)?.name_ru || "Документ"}{document.document_number ? ` · №${document.document_number}` : ""}</small></div><span className="reference-meta">{document.status} · {date(document.document_date)}</span><DocumentActions document={documentActions[document.id]}/></article>)}{!documents?.length && <p className="empty-state">Связанных документов пока нет.</p>}</div><div className="panel-footer-actions"><Link className="primary button-link" href={`/documents?object=${isCustomer ? "customer" : "supplier"}:${id}&link=${isCustomer ? "customer" : "supplier"}:${id}`}>Открыть журнал документов</Link></div></Fold>
        <Fold id="party.cards" defaultOpen={false} open={foldOpen(folds, "party.cards", false)} eyebrow="Новинки покупателя" title="Карты ввода товаров"
          summary={cards?.length ? `${cards.length} · ${cards.slice(0, 2).map(card => card.card_number).join(", ")}${cards.length > 2 ? "…" : ""}` : "карт пока нет"}><div className="reference-list">{cards?.map((card) => <Link className="reference-row counterparty-row-link" href={`/listing-cards/${card.id}`} key={card.id}><div><strong>{card.card_number} · {card.title || "Карта ввода товара"}</strong><small>Ввод в ассортимент покупателя · позиций {card.items?.length ?? 0}</small></div><span className="reference-meta">{cardStatuses[card.status] ?? card.status}</span></Link>)}{!cards?.length && <p className="empty-state">Карт ввода товаров пока нет.</p>}</div></Fold>
        {!!templates?.length && <Fold id="party.templates" defaultOpen={false} open={foldOpen(folds, "party.templates", false)} eyebrow="Индивидуальные формы" title="Шаблоны контрагента"
          summary={`${templates.length} · ${templates.slice(0, 2).map(template => template.name).join(", ")}${templates.length > 2 ? "…" : ""}`}><div className="reference-list">{templates.map((template) => <Link className="reference-row counterparty-row-link" href={`/templates/${template.id}`} key={template.id}><div><strong>{template.name}</strong><small>{one(template.type)?.name_ru || "Шаблон"} · {template.flow_direction === "input" ? "от поставщика" : "для покупателя"}</small></div><span className="reference-meta">{template.status}</span></Link>)}</div></Fold>}
      </>
      <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Хронология</p><h2>История карточки</h2></div><span className="page-count">{history.length}</span></div><div className="operation-history-list">{history.map((event, index) => <article className="operation-history-row" key={`${event.at}-${index}`}><time>{dateTime(event.at)}</time><div><strong>{event.title}</strong><small>{event.detail}</small></div></article>)}</div></section>
    </OperationTabs>
  </section></main>;
}
