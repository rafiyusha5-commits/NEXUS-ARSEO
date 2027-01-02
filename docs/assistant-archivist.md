# Справочный ассистент Nexus: покрытие и права

Ассистент работает только на чтение. Все выборки выполняются с сессией сотрудника; RLS и персональные запреты действуют. Модель выбирает раздел из разрешённого списка, но не получает SQL, имя произвольной таблицы или ключи.

| Раздел | Данные | Обязательные права | Дополнительно одно из прав |
|---|---|---|---|
| products | Товары: состав, КБЖУ, срок годности и хранение | products.view |  |
| packaging | Упаковка: веса, размеры и количество | products.view |  |
| identifiers | Артикулы поставщика и штрихкоды | products.view |  |
| product_suppliers | Поставщики конкретного товара | products.view |  |
| calculator | Данные мастер-калькулятора по товару | products.view |  |
| product_prices | Закупочная цена товара | products.view, prices.purchase.view |  |
| counterparties | Контрагенты, клиенты, поставщики и производители |  | customers.view, suppliers.view |
| contracts | Договоры |  | customers.view, suppliers.view |
| contract_terms | Условия договора: сроки, цены и требования |  | customers.view, suppliers.view |
| warehouses | Склады | warehouses.view |  |
| locations | Зоны и ячейки склада | warehouses.view |  |
| routes | Маршруты | suppliers.view |  |
| vehicles | Справочник автомобилей | suppliers.view |  |
| shipments | Поставки | shipments.view |  |
| shipment_items | Товары поставки, количества и распределение по машинам | shipments.view |  |
| stages | Этапы поставки | shipments.view |  |
| customs | Таможенное оформление | shipments.view |  |
| sales | Клиентские заказы и продажи | sales.view |  |
| sale_items | Позиции продаж и продажные цены | sales.view |  |
| batches | Партии, даты изготовления и сроки годности | inventory.view |  |
| balances | Остатки и резервы по партиям | inventory.view |  |
| movements | История движения товаров | inventory.view |  |
| tasks | Задачи | tasks.view |  |
| notifications | Мои уведомления | agent.use |  |
| documents | Журнал документов: реквизиты и статусы | documents.view |  |
| templates | Шаблоны документов | templates.view |  |
| listing_cards | Карты ввода и вывода товара | listing_cards.view |  |
| listing_items | Товары карты ввода/вывода | listing_cards.view |  |
| stickers | Макеты стикеров | stickers.view |  |
| sticker_orders | Заказы печати стикеров | stickers.view |  |
| marking | Заказы кодов маркировки | marking.view |  |
| forecasts | Прогнозы продаж | forecasts.view |  |
| forecast_lines | Товарные строки прогнозов | forecasts.view, forecasts.detail |  |
| purchase_plans | Планы закупок | purchase_plans.view |  |
| purchase_lines | Расчёт потребности и позиции закупок | purchase_plans.view, purchase_plans.detail |  |
| programs | Коммерческие программы и акции | commercial_programs.view |  |
| program_lines | Товары и условия коммерческой программы | commercial_programs.view, commercial_programs.detail |  |
| trade_terms | Торговые условия клиентов: ретро-бонус и плата за данные — процент, период, договор | trade_spend.view |  |
| trade_payments | Выплаты сетям: ретро-бонус, плата за данные, маркетинг, акционные бонусы — суммы, статусы, оплата | trade_spend.view |  |
| promo_claims | Расшифровки сетей по промо: номер, дата, статус, бонус | trade_spend.view |  |
| promo_claim_lines | Строки расшифровок сетей: товар, продано штук, заявленная сумма | trade_spend.view |  |
| trade_acts | Акты сетей (АВР): исполнитель, номер, дата, суммы, статус разнесения | trade_spend.view |  |
| expenses | Расходы и платежи | finance.view |  |
| cost_calculations | Расчёты себестоимости | prices.purchase.view | costing.view, costing.view_assigned |
| cost_items | Себестоимость товара в расчёте | prices.purchase.view | costing.view, costing.view_assigned |
| exchange_rates | Курсы валют | finance.view |  |
| currencies | Валюты | agent.use |  |
| integrations | Состояние интеграций | integrations.view |  |
| sync_runs | История синхронизации | integrations.view |  |
| audit | История изменений системы | audit.view |  |
| calculator_finance | Финансовые исходные данные калькулятора | products.view, prices.purchase.view |  |
| contacts | Контакты контрагентов |  | customers.view, suppliers.view |
| transports | Машины поставки и контакты водителя | shipments.view |  |
| document_amounts | Суммы документов | documents.view, prices.purchase.view |  |
| shipment_prices | Закупочные цены позиций поставки | shipments.view, prices.purchase.view |  |
| inventory_costs | Себестоимость партий товара | inventory.view, prices.purchase.view |  |
| calendar | Календарь плановых и фактических событий | calendar.view, shipments.view |  |
| employees | Справочник сотрудников | users.view |  |
| roles | Роли системы | roles.manage |  |
| permissions | Справочник прав | roles.manage |  |
| role_permissions | Права конкретной роли | roles.manage |  |
| returns | Возвраты от покупателей | sales.view |  |
| return_items | Строки возвратов: количество, причина и решение | sales.view |  |
| reservations | Резервы товара под заказы | sales.view |  |
| guarantee_letters | Гарантийные письма покупателям | sales.view |  |
| guarantee_items | Товары гарантийных писем | sales.view |  |
| sale_price_changes | История цен строк заказов | sales.view |  |
| sale_date_changes | Переносы даты отгрузки заказов | sales.view |  |
| sale_credit_decisions | Решения по кредиту при подтверждении заказа |  | sales.view, receivables.view |
| credit_terms | Кредитные условия клиентов: лимит и отсрочка | receivables.view |  |
| balance_adjustments | Корректировки сальдо клиентов | receivables.view |  |
| opening_balances | Начальные остатки дебиторки | receivables.view |  |
| reconciliation_acts | Акты сверки с клиентами | receivables.view |  |
| bank_imports | Загрузки банковских выписок | receivables.view |  |
| bank_lines | Поступления из банка: строки выписки | receivables.view |  |
| expense_allocations | Распределение расходов по товарам и партиям | finance.view |  |
| warehouse_documents | Складские документы: перемещения, списания, корректировки | inventory.view |  |
| warehouse_document_lines | Строки складских документов | inventory.view |  |
| transport_receipts | Приёмки машин на складе | shipments.view, inventory.view |  |
| transport_receipt_items | Строки приёмки: ожидалось, принято, брак, недостача | shipments.view, inventory.view |  |
| milestones | Вехи поставок: план и факт | calendar.view, shipments.view |  |
| stage_history | История этапов поставок | shipments.view |  |
| stage_templates | Шаблон этапов поставки: порядок, сроки, ответственные |  |  |
| logist_proposals | Предложения Логиста по поставкам | shipments.view, documents.view |  |
| approvals | Согласования: документы, поставки и другое |  | documents.view, shipments.view |
| document_versions | Версии документов: файл, размер, текущая | documents.view |  |
| document_links | Связи документов с поставками, машинами и заказами | documents.view |  |
| document_types | Виды документов |  |  |
| document_requirements | Обязательные документы по маршрутам и этапам |  | documents.view, documents.manage_requirements |
| carriers | Перевозчики: направления, рефрижераторы, условия оплаты | suppliers.view |  |
| brokers | Таможенные брокеры | suppliers.view |  |


## Отчёты (get_report, с 21.11.2026)

Те же функции базы, что у экранов Nexus; каждая сама проверяет права сотрудника, а ассистент вызывает только функции из фиксированного списка (`src/lib/agent/report-tools.ts`). Результат разворачивается в строки «поле: значение», идентификаторы остаются ссылками, пути к файлам, контрольные суммы, счета и секреты отбрасываются.

| Отчёт | Что даёт | Функция | Права |
|---|---|---|---|
| price_list | Прайс: действующие цены по видам цен | `price_list` | sales.view, products.view |
| price_history | История цен товара в прайсе | `price_list_history` | sales.view, products.view |
| brands | Бренды прайса и товары с брендом вне справочника | `brand_overview` | sales.view, products.view |
| vat_rates | Ставки НДС по странам | `vat_rate_history` | sales.view, products.view |
| batch_margins | Маржа партий товара по видам цен | `price_list_batch_margins` | prices.purchase.view, inventory.view |
| customer_prices | Условия цен клиента: вид цены, проценты по брендам, фиксированные цены | `customer_price_conditions` | customers.view, pricing.customer_terms.manage |
| customer_margins | Маржа клиента по товарам и партиям и его порог | `customer_margin_overview` | customers.view, pricing.customer_terms.manage, prices.purchase.view, inventory.view |
| payables | Кредиторская задолженность по получателям | `payables_summary` | finance.view |
| payables_payee | Кредиторка получателя: расходы, оплаты, авансы, переплаты | `payables_payee` | finance.view |
| receivables | Дебиторская задолженность клиентов | `customer_receivables` | receivables.view |
| customer_statement | Выписка клиента: отгрузки, оплаты, сальдо | `customer_statement` | receivables.view |
| credit_check | Кредитная проверка заказа: лимит, просрочка, отсрочка | `customer_credit_check` | sales.view |
| profitability | Прибыльность по поставкам, товарам или клиентам | `profitability_report` | prices.purchase.view, reports.view |
| profitability_lines | Прибыльность: строки отгрузок за период | `profitability_lines` | prices.purchase.view, reports.view |
| trade_profit | Прибыль клиентов после торговых затрат, маржа до и после | `customer_trade_profitability` | trade_spend.view, reports.view, prices.purchase.view |
| trade_accruals | Начисления ретро-бонусов и платы за данные: оборот, начислено, выставлено, оплачено, разница | `trade_accruals` | trade_spend.view |
| promo_results | Итоги промо: прирост против 8 недель до акции, затраты, окупаемость (прибыль — только с правами «Прибыльности») | `promo_results` | trade_spend.view |
| promo_claims | Расшифровки сети по промо со строками и пометками расхождений | `promo_claims_of` | trade_spend.view |
| trade_acts | Акты сетей, загруженные из PDF, и их строки | `trade_acts_open` | trade_spend.view |
| document_check | Сверка документов поставки: замечания по машинам и документам | `shipment_document_check` | documents.view, shipments.view |
| daily_summary | Сводка дня: поставки, заказы, склад, задачи | `operational_summary` | одно из: shipments.view, sales.view, inventory.view, tasks.view, reports.view |
| shelf_life_risks | Сроки годности под риском | `shelf_life_risks` | inventory.view, products.view |
| stock_cover | Хватит ли товара: что закончилось и закончится, по складам | `stock_cover` | purchase_plans.detail, products.view, inventory.view, sales.view, shipments.view |
| stock_cover_product | Один товар: склады, что едет, открытые заказы, партии, продажи по неделям | `stock_cover_product` | те же |
| supplier_order | Заказ поставщику: рекомендация по товарам; без поставщика — список поставщиков | `supplier_order` | те же |
| lapsed_customers | Клиенты, которые перестали заказывать или задерживаются | `customer_order_rhythm` | sales.view, customers.view |
| abc_revenue | ABC-анализ по выручке | `assortment_abc` | reports.view, sales.view |
| abc_profit | ABC-анализ по валовой прибыли | `assortment_abc` | reports.view, sales.view, prices.purchase.view |
| idle_stock | Товар без продаж и лишний запас | `idle_stock` | reports.view, inventory.view |
| order_shortages | Недопоставки покупателям, итоги по покупателям и товарам | `order_shortage_report` | sales.view |
| shipment_goods | Сумма закупки по заказу поставщику (код внутри поставки), по машине и по всей поставке | `my_shipment_item_purchase_prices` и строки поставки | shipments.view, prices.purchase.view |

Последние восемь отчётов (с 01.01.2027) проходят через тот же расчёт, что и экраны: база отдаёт исходные числа, а день,
когда товар закончится, рекомендуемый заказ и судьбу остатка считает код экрана (`src/lib/replenishment`, `src/lib/sales`,
`src/lib/analytics`). Перевод в строки ответа — `src/lib/agent/report-shapes.ts`. Поэтому ассистент называет те же числа,
что на экране, с теми же оговорками: «история продаж не подтверждена», «сохраните настройки поставщика».

`query` ищет фразу целиком; если её нет ни в одной строке — строки, где есть все слова («шоколад алматы»).

Номера заказов и поставок отчёты показывают целиком, как на экране: `SO-2026-000123`, `NAR-2026-0007` — и отдельным полем, и
внутри фразы («Отгрузка по заказу SO-2026-000123»). Раньше строка с таким номером скрывалась: год и номер вместе похожи на номер
удостоверения. Телефон, ИИН или паспорт рядом с номером скрываются как прежде (`maskReportText`, `src/lib/agent/masking.ts`).

## Проверка и включение

После прежних миграций 5200–5500 требуется `202609275600_agent_archivist.sql`: она расширяет только строгий формат служебной трассы. Бизнес-таблицы, роли и бюджет не меняются. Повторное применение допустимо.

Рекомендуемые ограничения для сложных запросов (с 21.11.2026): `AGENT_MAX_INPUT_TOKENS=150000`, `AGENT_MAX_OUTPUT_TOKENS=9000`, `AGENT_MAX_STEPS=8`, `AGENT_MAX_TOOL_CALLS=12`: один шаг с инструкциями и описаниями инструментов занимает около 30 тысяч токенов, и при 55 тысячах ассистент успевал сделать только один поиск. При тарифах ввода $2/M и вывода $12/M резерв модели равен $0.273; с голосом $0.293, в пределах прежнего резерва $0.30. Общий бюджет остаётся $5/месяц, лимит 20 вопросов/сутки. Реальный расход, а не резерв, записывается после ответа. В оценку входа входит размер определений инструментов.

Проверки прав выполняются при формировании доступных разделов, перед каждым инструментом, в слое Supabase и перед выдачей ответа. Для обычных таблиц также заново проверяется RLS видимость конкретных записей, включая смену ответственного. Перед отправкой в Telegram проверки повторяются. Условно закрытые строки договоров с закупочными ценами и расходы на стоимость товара требуют prices.purchase.view. Данные калькулятора с закупочными значениями читаются отдельным разделом calculator_finance.

Телефоны, контакты и публичные идентификаторы подставляет код из разрешённых записей; сами значения скрыты от модели. Паспортные номера, удостоверения, секреты и настройки подключения не выдаются. Финансовые суммы и валюты берутся только из разрешённых структурированных полей, а не из расчётов модели.

Страница поиска содержит не больше 20 записей; неполный результат отмечается, доступны offset и фильтры. Ответ показывает выбранные проверенные поля; промежуточные карточки поиска не добавляются к конкретному вопросу. Если модель не выбрала факты, код использует полные разрешённые карточки как запасной вариант. Точное совпадение артикула имеет приоритет над поиском по части строки. Ассортимент find_products отдельно собирается до 200 товаров. Длинный ответ Telegram приходит одним UTF-8 файлом, короткий — текстом. Повторной доставки при неизвестном исходе нет.

## Границы

Покрыты структурированные рабочие данные и сохранённый снимок калькулятора. Исходные PDF, DOCX, фотографии и сканы не становятся автоматически полнотекстовым архивом: для них доступны реквизиты и существующие результаты OCR; полный поиск по содержимому потребует отдельного индексирования. Ассистент не создаёт заказы, не меняет статусы, не назначает роли, не отправляет сообщения другим людям.

Административные сведения доступны только по соответствующим правам; пароли, Auth-токены и секреты интеграций исключены. Наличие поля в будущей миграции не открывает его автоматически: реестр расширяется явно и проверяется SQL-тестом против окончательной схемы.

Локальный polling работает пока компьютер и Nexus включены. Для круглосуточного доступа из поездки необходим постоянный интернет-хостинг приложения и обработки Telegram. Это не включается самим расширением данных.

## Примеры приёмки

- «Белки, жиры и углеводы товара <артикул>»: значения, основа (на 100 г/100 мл/порцию), ссылка на товар; отсутствующее значение не равно нулю.
- «Сколько штук и какой вес в коробе <артикул>»: упаковка по product_id.
- «Телефон водителя по поставке <номер>»: проверенный контакт в личном чате; номер удостоверения скрыт.
- «Какая закупочная цена <артикул>»: сумма и валюта при products.view + prices.purchase.view; без прав раздел не предлагается и прямой вызов отклоняется.
- «Себестоимость своей поставки»: существующий расчёт и версия; чужая назначенная поставка не читается при costing.view_assigned.
- «Планы закупок на октябрь»: заголовки; товарные строки дополнительно требуют purchase_plans.detail.
- Отзыв финансового права, смена ответственного или перепривязка Telegram во время обработки: ответ с данными не доставляется.
