// Where in Nexus a question to the assistant comes from: the assistant on every page (owner decision of 05.12.2026,
// docs/ai-assistant.md). Only a fixed label, a section of the assistant's registry, a validated record id and validated
// dates leave this function: nothing else the address could carry reaches the model. Shared by the browser (the label
// the panel shows) and the server (what the model is told); the server re-checks access to the record.

export type PageContext = { label: string; section?: string; id?: string; period?: { from: string; to: string } };

const ID = "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";
const record = (path: string, label: string, section: string): [RegExp, string, string] => [new RegExp(`^${path.replace(":id", ID)}$`, "i"), label, section];
const page = (path: string, label: string): [RegExp, string] => [new RegExp(`^${path.replace(":id", ID)}$`, "i"), label];

// The open record of a card is a row of the section (src/lib/agent/system-registry.ts) the assistant reads it from.
const RULES: Array<[RegExp, string, string?]> = [
  record("/shipments/:id", "Карточка поставки", "shipments"),
  record("/shipments/:id/reconcile", "Сверка поставки", "shipments"),
  record("/shipments/:id/receiving", "Приёмка поставки", "shipments"),
  record("/shipments/:id/report", "Отчёт по поставке", "shipments"),
  record("/shipments/:id/batches", "Партии поставки", "shipments"),
  record("/shipments/:id/workbook", "Рабочая книга заказа поставки", "shipments"),
  record("/documents/:id", "Карточка документа", "documents"),
  record("/products/:id", "Карточка товара", "products"),
  record("/replenishment/stock/:id", "Хватит ли товара: карточка товара", "products"),
  record("/counterparties/:id", "Карточка контрагента", "counterparties"),
  record("/finance/receivables/:id", "Расчёты с клиентом", "counterparties"),
  record("/sales/:id", "Заказ покупателя", "sales"),
  record("/warehouses/:id", "Карточка склада", "warehouses"),
  record("/inventory/:id", "Карточка партии", "batches"),
  record("/listing-cards/:id", "Карта ввода и вывода товара", "listing_cards"),
  record("/templates/:id", "Шаблон документа", "templates"),
  page("/inventory/movements/:id", "Складская операция"),
  page("/inventory/counts/:id", "Инвентаризация"),
  page("/", "Обзор"),
  page("/dashboard", "Дашборд руководителя"),
  page("/shipments", "Список поставок"),
  page("/shipments/from-drive", "Создание поставки из папки Drive"),
  page("/shipments/prepare", "Подготовка исторической поставки"),
  page("/documents", "Журнал документов"),
  page("/products", "Товары"),
  page("/counterparties", "Контрагенты"),
  page("/suppliers", "Поставщики"),
  page("/sales", "Продажи и заказы покупателей"),
  page("/sales/returns", "Возвраты от покупателей"),
  page("/sales/prices", "Цены продажи"),
  page("/sales/shortages", "Недопоставки покупателям"),
  page("/sales/lapsed-customers", "Клиенты, которые перестали заказывать"),
  page("/inventory", "Склад: остатки и партии"),
  page("/inventory/movements", "Движение товаров"),
  page("/inventory/counts", "Инвентаризации"),
  page("/warehouses", "Склады"),
  page("/finance", "Финансы"),
  page("/finance/cash", "Деньги: платёжный календарь"),
  page("/finance/payables", "Кредиторская задолженность"),
  page("/finance/receivables", "Дебиторская задолженность"),
  page("/analytics", "Аналитика"),
  page("/analytics/losses", "Потери по срокам годности"),
  page("/analytics/profitability", "Прибыльность"),
  page("/analytics/assortment", "Ассортимент: ABC и товар без продаж"),
  page("/calendar", "Календарь"),
  page("/tasks", "Задачи"),
  page("/notifications", "Уведомления"),
  page("/routes", "Маршруты"),
  page("/forecasts", "Прогнозы продаж"),
  page("/purchase-plans", "Планы закупок"),
  page("/replenishment", "Пополнение запасов"),
  page("/replenishment/stock", "Хватит ли товара: запас по товарам и складам"),
  page("/replenishment/order", "Заказ поставщику: рекомендуемое количество"),
  page("/commercial-programs", "Коммерческие программы"),
  page("/listing-cards", "Карты ввода и вывода товара"),
  page("/templates", "Шаблоны документов"),
  page("/stickers", "Стикеры и маркировка"),
  page("/logist", "Рабочее место логиста"),
  page("/freight", "Фрахт"),
  page("/integrations", "Интеграции"),
];

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value: string | null) => !!value && DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/** The page an address (path and query, as the browser has it) shows; null for pages the assistant does not know. */
export function pageContext(address: string | null | undefined): PageContext | null {
  if (typeof address !== "string" || address.length > 300 || !address.startsWith("/") || address.startsWith("//")) return null;
  let url: URL;
  try {
    url = new URL(address, "https://nexus.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "https://nexus.invalid") return null;
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
  for (const [pattern, label, section] of RULES) {
    const match = pattern.exec(path);
    if (!match) continue;
    const from = url.searchParams.get("from"), to = url.searchParams.get("to");
    const period = validDate(from) && validDate(to) && from! <= to! ? { from: from!, to: to! } : undefined;
    return { label, ...(section ? { section, id: match[1].toLowerCase() } : {}), ...(period ? { period } : {}) };
  }
  return null;
}

/** What the model is told about the page: the fixed label, the period shown, and the open record as a reference. */
export function pageContextText(context: PageContext, record: { section: string; id: string } | null) {
  const period = context.period ? `, период на странице: с ${context.period.from} по ${context.period.to}` : "";
  const open = record
    ? ` Открытая на странице запись (ссылка, не факт): ${JSON.stringify(record)}. Если сотрудник говорит «эта», «текущая», «здесь» или не называет объект, речь о ней; её данные прочитай инструментами.`
    : "";
  return `Сотрудник задаёт вопрос со страницы Nexus «${context.label}»${period}.${open}`;
}
