-- One invented import with two trucks and the papers that speak of its weight, for the check «Сверка» (202612300100).
-- Truck 1: 10 000 pieces, 5 000 kg in their own packaging, 6 000 kg in cartons, 6 250 kg with 10 pallets.
-- Truck 2: 3 500 pieces, 1 750 kg in their own packaging; half a pallet, so its full weight is unknown.
insert into auth.users(id,email,raw_user_meta_data) values
 ('cb000000-0000-4000-8000-000000000001','cw-director@test.local','{"full_name":"CW Director"}');
insert into public.user_roles(user_id,role_id) select 'cb000000-0000-4000-8000-000000000001',id from public.app_roles where code='director';
insert into public.counterparties(id,roles,legal_name,country,tax_id) values
 ('cb100000-0000-4000-8000-000000000001',array['manufacturer','supplier'],'CW supplier','FI','CW-FI');
insert into public.products(id,internal_sku,name,manufacturer_id,status) values
 ('cb200000-0000-4000-8000-000000000001','CW-001','{"ru":"Товар CW"}','cb100000-0000-4000-8000-000000000001','active');
insert into public.product_packaging(product_id,uom,units_per_parent,gross_weight_kg,net_weight_kg) values
 ('cb200000-0000-4000-8000-000000000001','piece',1,0.5,0.4),
 ('cb200000-0000-4000-8000-000000000001','box',10,6,null),
 ('cb200000-0000-4000-8000-000000000001','pallet',1000,null,null);

set session_replication_role=replica;
insert into public.contracts(id,counterparty_id,number,type,valid_to,status) values
 ('cb110000-0000-4000-8000-000000000001','cb100000-0000-4000-8000-000000000001','K-SUPPLY','supply',current_date+365,'active');
insert into public.shipments(id,shipment_number,type,supplier_id,contract_id,route_id,process_template_id,currency_id,destination_warehouse_id,responsible_user_id,created_by,status,planned_arrival_date)
values('cb300000-0000-4000-8000-000000000001','CW-1','import','cb100000-0000-4000-8000-000000000001','cb110000-0000-4000-8000-000000000001',
 (select id from public.routes limit 1),(select id from public.process_templates limit 1),(select id from public.currencies where code='EUR'),
 (select id from public.warehouses where code='AKT'),'cb000000-0000-4000-8000-000000000001','cb000000-0000-4000-8000-000000000001','in_transit',current_date+10);
insert into public.shipment_transports(id,shipment_id,sequence_no,status,planned_arrival_date,purchase_pallet_tare_kg) values
 ('cb310000-0000-4000-8000-000000000001','cb300000-0000-4000-8000-000000000001',1,'in_transit',current_date+10,25),
 ('cb310000-0000-4000-8000-000000000002','cb300000-0000-4000-8000-000000000001',2,'in_transit',current_date+10,25);
insert into public.shipment_items(shipment_id,shipment_transport_id,product_id,uom,ordered_quantity) values
 ('cb300000-0000-4000-8000-000000000001','cb310000-0000-4000-8000-000000000001','cb200000-0000-4000-8000-000000000001','piece',10000),
 ('cb300000-0000-4000-8000-000000000001','cb310000-0000-4000-8000-000000000002','cb200000-0000-4000-8000-000000000001','box',350);

create temp table cw_docs(n integer,type_code text,title text,kind text,status text,truck integer,data jsonb,valid_until date);
insert into cw_docs values
 (1,'sticker_layout','Стикер','other','needs_review',null,'{"net_weight_kg":100,"gross_weight_kg":0.5}',current_date-1),
 (2,'conformity_declaration','Декларация о соответствии','other','failed',null,'{}',null),
 (3,'other','Заказ клиента','specification','extracted',null,'{"net_weight_kg":1500,"gross_weight_kg":1875,"pallet_count":4,"contract_number":"K-CUSTOMER"}',null),
 (4,'cmr','CMR без коробов и паллет','waybill','extracted',1,'{"gross_weight_kg":"5 030,5"}',null),
 (5,'packing_list','Упаковочный лист','specification','extracted',1,'{"gross_weight_kg":3000}',null),
 (6,'cmr','CMR второй машины','waybill','extracted',2,'{"gross_weight_kg":1750}',null),
 (7,'packing_list','Общий упаковочный лист','specification','extracted',null,'{"gross_weight_kg":9000}',null),
 (8,'other','Скан накладной','waybill','extracted',1,'{"gross_weight_kg":3100}',null),
 (9,'cmr','CMR с полным весом','waybill','extracted',1,'{"gross_weight_kg":6260}',null);
insert into public.documents(id,document_type_id,title,valid_until,status,source,uploaded_by,current_version)
select ('cb400000-0000-4000-8000-00000000000'||n)::uuid,t.id,d.title,d.valid_until,'approved','manual_upload','cb000000-0000-4000-8000-000000000001',1
from cw_docs d join public.document_types t on t.code=d.type_code;
insert into public.document_versions(id,document_id,version_number,storage_path,original_filename,mime_type,file_size_bytes,is_current,uploaded_by)
select ('cb410000-0000-4000-8000-00000000000'||n)::uuid,('cb400000-0000-4000-8000-00000000000'||n)::uuid,1,
 'documents/cb400000-0000-4000-8000-00000000000'||n||'/0000000000000000000000000000000'||n||'-d.pdf','d.pdf','application/pdf',10,true,'cb000000-0000-4000-8000-000000000001'
from cw_docs;
insert into public.document_links(document_id,entity_type,entity_id,created_by)
select ('cb400000-0000-4000-8000-00000000000'||n)::uuid,case when truck is null then 'shipment' else 'shipment_transport' end,
 case when truck is null then 'cb300000-0000-4000-8000-000000000001' else 'cb310000-0000-4000-8000-00000000000'||truck end::uuid,'cb000000-0000-4000-8000-000000000001'
from cw_docs;
insert into public.shipment_source_extractions(id,shipment_id,document_id,document_version_id,source_kind,status,extracted_data,shipment_transport_id,extractor_version,requested_by)
select ('cb500000-0000-4000-8000-00000000000'||n)::uuid,'cb300000-0000-4000-8000-000000000001',('cb400000-0000-4000-8000-00000000000'||n)::uuid,('cb410000-0000-4000-8000-00000000000'||n)::uuid,
 kind,status,data,case when truck is not null then ('cb310000-0000-4000-8000-00000000000'||truck)::uuid end,'rules-test','cb000000-0000-4000-8000-000000000001'
from cw_docs;
set session_replication_role=origin;

-- What the check says of one document: «severity:code:field», in the order of the field and the code.
create function pg_temp.said(p_document integer) returns text language sql as $$
 select coalesce(string_agg(concat_ws(':',f->>'severity',f->>'code',f->>'field'),' | ' order by f->>'field',f->>'code'),'')
 from jsonb_array_elements(private.document_check_findings('cb300000-0000-4000-8000-000000000001',current_date)) f
 where f->>'document_id'='cb400000-0000-4000-8000-00000000000'||p_document $$;
