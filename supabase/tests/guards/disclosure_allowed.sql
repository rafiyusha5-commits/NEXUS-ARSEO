-- What functions show on purpose although the employee has no right to open the section itself.
-- One line = one decision: denied right, function, what is shown. Everything else fails the test (disclosure.sql).
-- Remove the lines of a function that is deleted: disclosure_allowed names only functions that exist.

-- Promo results and open trade acts are reports of their own right; they name the programme they are about.
insert into guard_allowed(denied,function,shown) select 'commercial_programs.view',f,s from (values
 ('promo_results','commercial_programs.name'),
 ('promo_results','дата скрытой строки'),
 ('trade_acts_open','commercial_programs.name'),
 ('trade_acts_open','дата скрытой строки')) v(f,s);

-- Debts, statements, orders to pick and profit reports have rights of their own and name the customer they are about.
insert into guard_allowed(denied,function,shown) select 'customers.view',f,s from (values
 ('customer_receivables','counterparties.legal_name'),
 ('customer_receivables','counterparties.short_name'),
 ('customer_receivables','counterparties.tax_id'),
 ('customer_statement','counterparties.legal_name'),
 ('customer_statement','counterparties.short_name'),
 ('customer_statement','counterparties.tax_id'),
 ('customer_trade_profitability','counterparties.legal_name'),
 ('executive_dashboard','counterparties.short_name'),
 ('order_pick_list','counterparties.legal_name'),
 ('order_shortage_report','counterparties.legal_name'),
 ('profitability_lines','counterparties.legal_name'),
 ('run_shipment_document_check','contracts.number'),
 ('shipment_document_check','contracts.number'),
 ('trade_acts_open','counterparties.legal_name'),
 ('trade_acts_open','counterparties.short_name')) v(f,s);

-- Returns, counts, picking and margins show the batch they work with: number and expiry date, without balances of other batches.
insert into guard_allowed(denied,function,shown) select 'inventory.view',f,s from (values
 ('customer_return_options','inventory_batches.batch_number'),
 ('customer_return_options','дата скрытой строки'),
 ('historical_sale_receipt_preview','inventory_batches.batch_number'),
 ('historical_sale_receipt_preview','дата скрытой строки'),
 ('inventory_count_catalog','inventory_batches.batch_number'),
 ('inventory_count_catalog','дата скрытой строки'),
 ('inventory_count_review','inventory_batches.batch_number'),
 ('inventory_count_review','дата скрытой строки'),
 ('inventory_count_sheet','inventory_batches.batch_number'),
 ('inventory_count_sheet','inventory_operation_documents.document_number'),
 ('inventory_count_sheet','дата скрытой строки'),
 ('order_pick_list','inventory_batches.batch_number'),
 ('order_pick_list','дата скрытой строки'),
 ('profitability_lines','inventory_batches.batch_number'),
 ('reserve_customer_order_item_fefo','inventory_batches.batch_number')) v(f,s);

-- Stock, sales and loss reports show the article of the product they count.
insert into guard_allowed(denied,function,shown) select 'products.view',f,s from (values
 ('assortment_abc','products.internal_sku'),
 ('customer_return_options','products.internal_sku'),
 ('historical_sale_receipt_preview','products.internal_sku'),
 ('idle_stock','products.internal_sku'),
 ('inventory_count_catalog','products.internal_sku'),
 ('inventory_count_review','products.internal_sku'),
 ('inventory_count_sheet','products.internal_sku'),
 ('loss_report_lines','products.internal_sku'),
 ('loss_risk','products.brand'),
 ('loss_risk','products.internal_sku'),
 ('order_pick_list','products.internal_sku'),
 ('order_shortage_report','products.internal_sku'),
 ('profitability_lines','products.internal_sku'),
 ('promo_results','products.internal_sku'),
 ('shipment_expected_batches','products.internal_sku')) v(f,s);

-- The statement of a customer and the profit reports show the numbers of the orders and returns they consist of.
insert into guard_allowed(denied,function,shown) select 'sales.view',f,s from (values
 ('customer_statement','customer_returns.return_number'),
 ('customer_statement','sales.sale_number'),
 ('loss_report_lines','customer_returns.return_number'),
 ('profitability_lines','sales.sale_number')) v(f,s);

-- Costs, losses and profit are explained by the shipment they come from: its number only.
insert into guard_allowed(denied,function,shown) select 'shipments.view',f,s from (values
 ('batch_cost_recalculation_preview','shipments.shipment_number'),
 ('loss_report_lines','shipments.shipment_number'),
 ('profitability_lines','shipments.shipment_number')) v(f,s);

-- Debts name the supplier they are owed to.
insert into guard_allowed(denied,function,shown) select 'suppliers.view',f,s from (values
 ('customer_statement','counterparties.legal_name'),
 ('customer_statement','counterparties.short_name'),
 ('customer_statement','counterparties.tax_id'),
 ('payables_summary','counterparties.legal_name'),
 ('payables_summary','counterparties.short_name')) v(f,s);

-- Counts, picking and stock reports show the code of the warehouse or place, not its card.
insert into guard_allowed(denied,function,shown) select 'warehouses.view',f,s from (values
 ('inventory_count_review','warehouse_locations.code'),
 ('inventory_count_sheet','warehouse_locations.code'),
 ('loss_report_lines','warehouses.code'),
 ('loss_risk','warehouses.code'),
 ('order_pick_list','warehouse_locations.code'),
 ('shelf_life_risks','warehouses.code'),
 ('stock_cover','warehouses.code'),
 ('stock_cover_product','warehouses.code'),
 ('supplier_order','warehouses.code')) v(f,s);

do $$ declare v text; begin
 select string_agg(distinct function,', ') into v from guard_allowed a where not exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=a.function);
 if v is not null then raise exception 'В supabase/tests/guards/disclosure_allowed.sql остались удалённые функции: %', v; end if;
end $$;
