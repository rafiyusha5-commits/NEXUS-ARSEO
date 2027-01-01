import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
// After the first check the button of a Drive folder reads «Обновить из Drive» (202611220300).
const SCAN_FOLDER=/^(Проверить папку|Обновить из Drive)$/;

export async function runHistoricalForms({chromium,base,email,password,restrictedEmail,refs,sql,output,fixtures}){
  const browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const page=await context.newPage();
  page.on('pageerror',error=>console.error('BROWSER PAGE ERROR:',error.message));
  page.on('requestfailed',request=>console.error('BROWSER REQUEST FAILED:',request.method(),request.url(),request.failure()?.errorText));
  page.setDefaultTimeout(20000);
  page.setDefaultNavigationTimeout(30000);
  const scenarioTimeout=setTimeout(()=>{console.error('Browser scenario exceeded 12 minutes');void context.close();},720000);
  const evidence={fullBrowserE2E:false,steps:[],checkpoints:[],twoTabWrites:false,manualConfirmationsPreserved:false};
  const q=text=>JSON.parse(sql(text));
  const step=name=>{evidence.steps.push(name);console.log('BROWSER STEP:',name)};
  const go=async path=>{await page.goto(base+path);await page.waitForLoadState('networkidle');assert.ok(!page.url().includes('/login'),`Session unexpectedly lost: ${path}`)};
  async function submit(form,label){
    const button=label?form.getByRole('button',{name:label,exact:true}):form.locator('button[type="submit"],button:not([type])').last();
    const responsePromise=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().startsWith(base));
    await button.click();
    if(label==='Распознать и сверить'&&!evidence.ocrIndicator){
      await page.getByRole('button',{name:'Распознаём…',exact:true}).waitFor({state:'visible'});
      evidence.ocrIndicator=true;
    }
    const response=await responsePromise;
    console.log('FORM:',label??'submit',response.status(),response.headers()['x-action-redirect']??'(no redirect)');
    const redirect=response.headers()['x-action-redirect']?.split(';')[0]??response.headers().location;
    if(redirect)await page.waitForURL(new URL(redirect,base).href);
    await page.waitForLoadState('networkidle');
    const u=new URL(page.url());
    for(const key of ['error','source_error','drive_error'])if(u.searchParams.has(key)){
      const message=u.searchParams.get(key);
      // Existing UI uses source_error for a successful OCR batch that needs human review.
      // Only the explicit zero-unread summary is allowed; actual extraction rows are asserted next.
      if(key==='source_error'&&(label==='Распознать и сверить'||label?.startsWith('Загрузить отмеченные'))&&/^Готово к проверке: \d+; нужна проверка: \d+; не прочитано: 0(?:;|\.)/.test(message))continue;
      throw new Error(`${key}: ${message}`);
    }
  }
  async function fill(form,values){for(const [name,value] of Object.entries(values)){
    const field=form.locator(`[name="${name}"]`);
    if(await field.evaluate(el=>el.tagName)==='SELECT')await field.selectOption(String(value));
    else await field.fill(String(value));
  }}
  // The «Документы» tab of a shipment is a list of things to do (22.12.2026): the Drive folder and one document open
  // over it, the way a person gets there. «Распознать и сверить» is behind «⋯».
  const drive=async()=>{await go(`/shipments/${shipment}?tab=documents`);await page.getByRole('button',{name:'+ Добавить',exact:true}).click();
    await page.getByRole('link',{name:/^Из папки Google Drive/}).click();await page.locator('.doc-drawer #drive-folder').waitFor();await page.waitForLoadState('networkidle');};
  const openDocument=async id=>{await go(`/shipments/${shipment}?tab=documents`);
    const row=page.locator(`a.todo-row[data-document="${id}"]`),ready=page.locator('.todo-fold');
    if(!await row.count()&&await ready.count())await ready.click();
    await row.first().click();const drawer=page.locator('.doc-drawer');await drawer.locator('#source-documents').waitFor();await page.waitForLoadState('networkidle');return drawer;};
  const recognise=async()=>{await page.getByRole('button',{name:'Другие действия с документами',exact:true}).click();return page.locator('#recognise-documents');};
  // A value is a line with ✎; the input appears in its place.
  async function correct(form,key,value){const line=form.locator('.review-field').filter({has:page.locator(`[name="field_${key}"]`)});
    const missing=form.locator('details').filter({has:page.locator(`[name="field_${key}"]`)});if(await missing.count()&&await missing.getAttribute('open')===null)await missing.locator('summary').click();
    await line.getByRole('button').click();await form.locator(`input[name="field_${key}"]:not([type="hidden"])`).fill(value);}
  const formWith=(name,value)=>page.locator('form').filter({has:page.locator(`input[name="${name}"][value="${value}"]`)});
  const buttonForm=label=>page.locator('form').filter({has:page.getByRole('button',{name:label,exact:true})});
  const date=days=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
  let shipment;
  const expenseOf=id=>q(`select to_jsonb(id) from public.expenses where shipment_id='${id}' order by created_at desc limit 1;`);
  const items=()=>q(`select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'sku',p.internal_sku,'transport',i.shipment_transport_id,'qty',i.ordered_quantity) order by i.id),'[]') from public.shipment_items i join public.products p on p.id=i.product_id where shipment_id='${shipment}';`);
  const snapshot=()=>q(`select jsonb_build_object(
    'stock',(select coalesce(jsonb_object_agg(uom,n),'{}') from(select bal.uom,sum(bal.quantity_on_hand) n from public.inventory_balances bal join public.inventory_batches b on b.id=bal.batch_id join public.products p on p.id=b.product_id where p.internal_sku in('990001','990002') group by bal.uom)s),
    'reserved',(select coalesce(sum(bal.quantity_reserved),0) from public.inventory_balances bal join public.inventory_batches b on b.id=bal.batch_id join public.products p on p.id=b.product_id where p.internal_sku in('990001','990002')),
    'movements',(select count(*) from public.inventory_movements m join public.inventory_batches b on b.id=m.batch_id join public.products p on p.id=b.product_id where p.internal_sku in('990001','990002')),
    'receipts',(select count(*) from public.shipment_transport_receipts where shipment_id='${shipment}'));`);
  const checkpoint=(stage,expected)=>{const actual=snapshot();for(const [k,v]of Object.entries(expected))assert.deepEqual(actual[k],v,stage+': '+k);evidence.checkpoints.push({stage,...actual});step(stage)};
  try{
    await page.goto(base+'/login');
    await page.locator('[name="email"]').fill(email);await page.locator('[name="password"]').fill(password);
    await submit(page.locator('form'),'Войти');assert.ok(!page.url().includes('/login'));step('authenticated login');
    await go('/shipments');
    await page.locator('details.create-disclosure > summary').click();
    const create=page.locator('form.shipment-form');
    await fill(create,{project_code:'BROWSER-HISTORICAL',supplier_id:refs.supplier,route_id:refs.route,warehouse_id:refs.warehouse,currency_id:refs.eur});
    await submit(create,'Создать поставку');
    shipment=new URL(page.url()).pathname.split('/').at(-1);assert.match(shipment,/^[0-9a-f-]{36}$/);
    step('shipment created through form');
    // From the list the card opens in a panel over the list (owner decision of 05.12.2026, docs/side-panel.md): Next
    // intercepts the move; a tab changes the card inside the panel; Esc returns to the list; «Открыть полностью» and a
    // direct address show the full page.
    await go('/shipments');
    const row=page.locator(`a.shipment-row[href="/shipments/${shipment}"]`),panel=page.getByRole('dialog',{name:'Карточка поставки'});
    await row.click();await panel.waitFor();
    assert.equal(new URL(page.url()).pathname,`/shipments/${shipment}`);
    assert.equal(await page.locator('.shipments-page .shipment-list').count(),1,'the list stays under the panel');
    assert.equal(await panel.locator('.sidebar').count(),0,'the card in the panel has no menu');
    await panel.locator('#operation-tab-items').click();
    await page.waitForURL(url=>url.searchParams.get('tab')==='items');
    await panel.locator('#operation-tab-items[aria-current="page"]').waitFor();
    await panel.locator('#operation-tab-items').focus();await page.keyboard.press('Escape');
    await page.waitForURL(url=>url.pathname==='/shipments');await panel.waitFor({state:'detached'});
    await row.click();await panel.waitFor();
    await panel.getByRole('link',{name:'Открыть полностью'}).click();
    await page.waitForLoadState('networkidle');
    assert.equal(new URL(page.url()).pathname,`/shipments/${shipment}`);
    assert.equal(await page.getByRole('dialog',{name:'Карточка поставки'}).count(),0,'the full page, not the panel');
    assert.equal(await page.locator('main.app-shell .sidebar').count(),1,'the full page has the menu');
    // A tab of the full card stays on the full page (Next intercepts it as well when not prefetched yet).
    await page.locator('#operation-tab-delivery').click();
    await page.waitForURL(url=>url.searchParams.get('tab')==='delivery');await page.waitForLoadState('networkidle');
    await page.locator('#operation-tab-delivery[aria-current="page"]').waitFor();
    assert.equal(await page.getByRole('dialog',{name:'Карточка поставки'}).count(),0,'a tab of the full card opens no panel');
    step('shipment card in a panel from the list, full page on request');
    await go(`/shipments/${shipment}?tab=items`);
    // Positions are a goods table (17.12.2026): the manual form opens from «+ Добавить вручную», a line's fields by ✎.
    for(const [product,quantity,price] of [[refs.a,100,2],[refs.b,50,3]]){
      await page.locator('details.shipment-add-item > summary').click();
      const f=page.locator('details.shipment-add-item form').filter({has:page.locator('select[name="product_id"]')});
      await fill(f,{product_id:product,ordered_quantity:quantity,unit_price:price});await submit(f,'Добавить');
      await go(`/shipments/${shipment}?tab=items`);
    }
    await go(`/shipments/${shipment}?tab=delivery`);
    for(const letter of ['A','B']){
      await page.locator('details.transport-add > summary').click();
      const f=page.locator('details.transport-add form');
      await fill(f,{vehicle_plate:'PILOT-'+letter,trailer_plate:'TRAILER-'+letter,driver_name:'Synthetic Driver '+letter});
      await submit(f,'Добавить автомобиль');await go(`/shipments/${shipment}?tab=delivery`);
    }
    const vehicles=q(`select jsonb_agg(jsonb_build_object('id',id,'no',sequence_no) order by sequence_no) from public.shipment_transports where shipment_id='${shipment}';`);
    assert.equal(vehicles.length,2);
    for(const [sku,qty,vehicle]of [['990001',60,vehicles[0]],['990001',40,vehicles[1]],['990002',50,vehicles[1]]]){
      await go(`/shipments/${shipment}?tab=items`);
      const item=items().find(i=>i.sku===sku&&!i.transport);assert.ok(item);
      const line=page.locator('details.item-line').filter({has:page.locator(`input[name="item_id"][value="${item.id}"]`)});
      await line.locator('summary').click();
      const f=line.locator('form').filter({has:page.locator(`input[name="item_id"][value="${item.id}"]`)}).filter({has:page.locator('select[name="transport_id"]')});
      await fill(f,{transport_id:vehicle.id,quantity:qty});await submit(f,'Распределить');
    }
    assert.equal(items().reduce((n,i)=>n+Number(i.qty),0),150);step('two vehicles and cargo allocation');
    await drive();
    let f=page.locator('#drive-folder form').filter({has:page.locator('[name="folder"]')});
    await fill(f,{folder:`https://drive.google.com/drive/folders/${fixtures.folder}`});await submit(f,'Привязать папку');
    await drive();
    await submit(page.locator('#drive-folder form').filter({has:page.getByRole('button',{name:SCAN_FOLDER,exact:true})}),SCAN_FOLDER);
    const typeIds=q("select jsonb_object_agg(code,id) from public.document_types;");
    // The files of the folder are one line each (13.12.2026): the type of every file, its mark, then one upload.
    await drive();
    for(const file of fixtures.files){
      const code=file.key.startsWith('cmr')?'cmr':file.key==='packing'?'packing_list':file.key==='customs'?'customs_declaration':'invoice';
      assert.ok(typeIds[code],code);
      await page.locator(`#drive-folder select[name="type:${file.id}"]`).selectOption(typeIds[code]);
      const mark=page.locator(`#drive-folder input[type="checkbox"][name="file_id"][value="${file.id}"]`);
      if(!await mark.isChecked())await mark.check();
    }
    f=page.locator('#drive-folder .drive-batch-bar');
    await f.locator('input[name="confirm"]').check();await submit(f,`Загрузить отмеченные (${fixtures.files.length})`);
    // The tab reads the uploaded files at once (202612130100) and reports it in the recognition notice.
    await page.waitForURL(url=>/[?&]source_(success|error)=/.test(url.search),{timeout:120000});
    const auto=new URL(page.url()).searchParams;
    // As after the button: source_error also carries a finished run whose results wait for review.
    assert.ok(auto.has('source_success')||/^Готово к проверке: \d+; нужна проверка: \d+; не прочитано: 0(?:;|\.)/.test(auto.get('source_error')??''),page.url());
    assert.equal(q(`select count(*) from public.shipment_drive_files where shipment_id='${shipment}' and imported_document_id is not null;`),5);
    step('five files imported via read-only folder form');
    await go(`/shipments/${shipment}?tab=documents`);
    await submit(await recognise(),'Распознать и сверить');
    const sources=()=>q(`select jsonb_agg(jsonb_build_object('id',e.id,'document',e.document_id,'status',e.status,'file',f.file_id,'data',e.extracted_data,'confirmed',e.confirmed_data,'reviewed',e.reviewed_at,'transport',e.shipment_transport_id) order by e.id) from public.shipment_source_extractions e join public.shipment_drive_files f on f.imported_document_id=e.document_id and f.shipment_id=e.shipment_id where e.shipment_id='${shipment}' and e.status<>'superseded';`);
    assert.equal(sources().length,5);
    assert.ok(sources().every(s=>['extracted','needs_review'].includes(s.status)),JSON.stringify(sources()));
    assert.equal(sources().find(s=>s.file.endsWith('_invoice')).data.commodity_invoice.items.length,2);
    assert.equal(sources().find(s=>s.file.endsWith('_packing')).data.packing_evidence.total,150);
    assert.equal(sources().find(s=>s.file.endsWith('_customs')).data.customs_record.items.length,2);
    evidence.fourDocumentTypesParsed=true;
    step('real OCR pipeline through synthetic HTTP boundary');
    // Review generic requisites through the actual source forms. No direct review RPC.
    for(const source of sources()){
      let details=await openDocument(source.document);
      const file=fixtures.files.find(file=>file.id===source.file);
      if(file.key.startsWith('cmr')){
        const contextForm=details.locator('form').filter({has:page.locator('[name="context_reason"]')});
        const machine=details.locator('details').filter({has:page.locator('[name="context_reason"]')});if(await machine.getAttribute('open')===null)await machine.locator('summary').click();
        await fill(contextForm,{transport_id:vehicles[file.key==='cmr1'?0:1].id,context_reason:'Synthetic original identifies this transport'});
        await submit(contextForm,'Сохранить машину');
        assert.equal(new URL(page.url()).searchParams.get('doc'),source.document,'the document stays open after its vehicle is saved');
        details=page.locator('.doc-drawer');
      }
      f=details.locator('form').filter({has:page.getByRole('button',{name:'Всё верно',exact:true})});
      if(file.key==='customs'){
        f=details.locator('form').filter({has:page.locator('[name="review_note"]')});
        await fill(f,{review_note:'Synthetic declaration original and commodity lines checked; no company data'});
        await f.locator('[name="checked"]').check();await submit(f,'Подтвердить сверку декларации');
      }else{
        if(file.key==='invoice')await correct(f,'order_number','MANUAL-ORDER-VERIFIED');
        // The scenario fills the shipment by its own steps: the documents only confirm what they say.
        const apply=f.locator('[name="apply_to_shipment"]');if(await apply.count())await apply.uncheck();
        await submit(f,'Всё верно');
      }
    }
    const confirmedBefore=sources().filter(s=>s.status==='confirmed');
    assert.equal(confirmedBefore.length,5,'All five sources must be manually confirmed');
    assert.equal(confirmedBefore.find(s=>s.file.endsWith('_invoice')).confirmed.order_number,'MANUAL-ORDER-VERIFIED');
    await go(`/shipments/${shipment}?tab=documents`);
    await submit(await recognise(),'Распознать и сверить');
    assert.deepEqual(sources().filter(s=>s.status==='confirmed'),confirmedBefore);evidence.manualConfirmationsPreserved=true;
    await drive();
    await submit(page.locator('#drive-folder form').filter({has:page.getByRole('button',{name:SCAN_FOLDER,exact:true})}),SCAN_FOLDER);
    assert.equal(q('select count(*) from public.documents;'),5);
    assert.equal(q('select count(*) from public.document_versions;'),5);
    assert.deepEqual(sources().filter(s=>s.status==='confirmed'),confirmedBefore);
    assert.equal(items().reduce((n,i)=>n+Number(i.qty),0),150);
    step('manual confirmations survive repeated recognition');
    // Explicit employee action, not OCR auto-application: the invoice covers the whole shipment.
    // Its 100 pieces of Alpha are manually distributed 60/40 across the existing vehicle lines.
    const invoiceSource=sources().find(s=>s.file.endsWith('_invoice'));
    for(let attempt=0;attempt<2;attempt++){
      const details=await openDocument(invoiceSource.document);
      const quantities=details.locator('form.document-quantities');
      const lines=details.locator('details').filter({has:page.locator('form.document-quantities')}).first();if(await lines.getAttribute('open')===null)await lines.locator('summary').first().click();
      for(const item of items())await quantities.locator(`[name="qty_${item.id}"]`).fill(String(item.qty));
      await quantities.locator('[name="target"]').selectOption('both');
      await quantities.locator('[name="checked"]').check();
      await submit(quantities,'Записать количества');
      assert.equal(q(`select count(*) from public.shipment_item_quantity_confirmations where shipment_id='${shipment}';`),6,'repeat confirmation must not add history');
    }
    step('document quantities explicitly confirmed through existing form; retry kept six history rows');
    const documents=q(`select jsonb_object_agg(file_id,imported_document_id) from public.shipment_drive_files where shipment_id='${shipment}';`);
    // Each CMR names the plate of its truck: reading it put it there (01.01.2027). A link taken off by mistake is found missing, then added by the form.
    const cmr=number=>documents[fixtures.files.find(x=>x.key===`cmr${number}`).id];
    const cmrTrucks=()=>[1,2].map(number=>q(`select coalesce(jsonb_agg(entity_id),'[]') from public.document_links where document_id='${cmr(number)}' and entity_type='shipment_transport' and removed_at is null;`));
    assert.deepEqual(cmrTrucks(),vehicles.map(vehicle=>[vehicle.id]),'each CMR is linked to the truck it names');
    const openLinks=async()=>{await go(`/documents/${cmr(2)}`);const links=page.locator('details[data-fold="document-links"]');if(await links.getAttribute('open')===null)await links.locator(':scope > summary').click();return links;};
    await submit((await openLinks()).locator('.doc-link-row').filter({hasText:'Автомобиль №2'}).locator('form'),'Снять связь');
    await go(`/shipments/${shipment}/report`);
    assert.match(await page.locator('body').innerText(),/CMR[^\n]*автомобиль №2/i);
    evidence.missingSecondCmrDetected=true;
    await openLinks();f=buttonForm('Добавить связь');
    const option=await f.locator('select[name="link"] option').filter({hasText:'Автомобиль №2'}).first().getAttribute('value');
    assert.equal(option,`shipment_transport:${vehicles[1].id}`);await fill(f,{link:option});await submit(f,'Добавить связь');
    assert.deepEqual(cmrTrucks(),vehicles.map(vehicle=>[vehicle.id]));
    // The common journal (22.12.2026): a shelf of shipments, a search, the card with the sheet and ✎.
    await go('/documents');const shelf=page.locator('details.journal-shelf').filter({hasText:'Поставки'}).first();
    if(await shelf.getAttribute('open')===null)await shelf.locator('summary').click();
    const number=q(`select to_jsonb(shipment_number) from public.shipments where id='${shipment}';`);
    await shelf.locator('a.todo-row').filter({hasText:number}).waitFor();
    await page.screenshot({path:join(output,'documents-journal-1440.png'),fullPage:true});
    await page.locator('.journal-find [name="q"]').fill('CMR');await page.getByRole('button',{name:'Найти',exact:true}).click();
    await page.waitForURL(url=>url.searchParams.get('q')==='CMR');await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('.todo-list a.todo-row').count(),2,'both CMRs and nothing else');
    await page.setViewportSize({width:390,height:844});await page.screenshot({path:join(output,'documents-search-390.png'),fullPage:true});await page.setViewportSize({width:1440,height:1000});
    await go('/documents?panel=upload');await page.locator('.doc-drawer').getByText('К чему относится').waitFor();await page.keyboard.press('Escape');
    await page.locator('.doc-drawer').waitFor({state:'detached'});assert.equal(new URL(page.url()).search,'');
    const card=documents[fixtures.files.find(x=>x.key==='invoice').id],named=()=>q(`select to_jsonb(title) from public.documents where id='${card}';`),title=named();
    await go(`/documents/${card}`);await page.locator('.document-page .doc-sheet').waitFor();
    await page.screenshot({path:join(output,'document-card-1440.png'),fullPage:true});
    await page.locator('.document-page .doc-card-edit>summary').click();
    f=page.locator('.document-page form').filter({has:page.locator('[name="title"]')});await fill(f,{title:`${title} (проверка)`});await submit(f,'Сохранить');
    assert.equal(named(),`${title} (проверка)`);evidence.documentsJournal=true;
    step('documents journal: shelves, search, adding, card with the sheet and editing in place');
    await go(`/shipments/${shipment}/report`);
    assert.doesNotMatch(await page.locator('body').innerText(),/CMR[^\n]*автомобиль №[12]/i);
    evidence.bothCmrsPresent=true;step('missing second CMR detected and resolved by document link form');
    for(const [index,vehicle]of vehicles.entries()){
      await go(`/shipments/${shipment}?tab=delivery`);
      f=formWith('transport_id',vehicle.id).filter({has:page.locator('select[name="status"]')});
      await fill(f,{status:'in_transit'});await submit(f,'Сохранить');
      await go(`/shipments/${shipment}?tab=delivery`);
      f=formWith('transport_id',vehicle.id).filter({has:page.locator('select[name="status"]')});
      await fill(f,{status:'arrived'});await submit(f,'Сохранить');
      await go(`/shipments/${shipment}/receiving?transport=${vehicle.id}`);
      f=page.locator('form.receiving-form');
      // The packing list fills in the batch and its expiry (30.12.2026), a proposal the employee may correct.
      assert.match(await f.locator('#receiving-prefill').innerText(),/Форма заполнена по документам:[\s\S]*упаковочный лист/);
      for(const item of items().filter(i=>i.transport===vehicle.id)){
        const row=f.locator('fieldset').filter({has:page.locator(`input[name="item_id"][value="${item.id}"]`)});
        assert.deepEqual(await Promise.all(['expected_quantity','accepted_quantity','batch_number','expiry_date'].map(name=>row.locator(`[name="${name}"]`).inputValue())),
          [String(item.qty),String(item.qty),item.sku==='990001'?'LOT1':'LOT2','2100-01-01'],'batch, expiry and quantity from the packing list');
        await fill(row,{accepted_quantity:index===0?57:item.qty,damaged_quantity:index===0?1:0,
          batch_number:`BROWSER-${index}-${item.sku}`,manufacture_date:date(index===0?-300:-30),expiry_date:date(index===0?100:370),
          discrepancy_reason:index===0?'Synthetic: 2 missing and 1 damaged':''});
      }
      await fill(f,{performed_by_name:'Synthetic Receiver',notes:'Disposable browser pilot'});
      // A form filled in from documents is not sent until the expiries are compared with the boxes.
      const compared=f.locator('[name="expiry_checked"]');assert.equal(await compared.evaluate(box=>box.required&&!box.checked),true);await compared.check();
      await submit(f,'Завершить приёмку');
      // Refresh cannot repeat the receipt; the form is no longer available.
      await go(`/shipments/${shipment}/receiving?transport=${vehicle.id}`);
      assert.equal(await page.locator('form.receiving-form').count(),0);
      assert.match(await page.locator('body').innerText(),/уже принят/);
    }
    checkpoint('received',{stock:{piece:147},reserved:0,movements:3,receipts:2});
    const provenance=()=>q(`select jsonb_agg(jsonb_build_object('id',id,'vehicle',source_shipment_transport_id,'product',product_id) order by id) from public.inventory_batches where product_id in('${refs.a}','${refs.b}');`);
    const receivedBatches=provenance();assert.equal(receivedBatches.length,3);
    assert.ok(receivedBatches.every(b=>vehicles.some(v=>v.id===b.vehicle)));
    assert.equal(q(`select sum(received_quantity) from public.shipment_items where shipment_id='${shipment}';`),148);
    const beforeQuantityRead=snapshot();
    await go(`/shipments/${shipment}?tab=quantities`);
    const quantityPanel=page.getByRole('region',{name:'Откуда взялось количество',exact:true});
    assert.equal(await quantityPanel.locator('.quantity-lineage-item').count(),3);
    assert.match(await quantityPanel.innerText(),/годное 57 · повреждение 1 · недостача 2/);
    assert.match(await quantityPanel.innerText(),/включая повреждение/);
    assert.ok(await quantityPanel.locator('a[href^="/documents/"]').count()>=6,'available quantity sources missing');
    assert.match(await quantityPanel.innerText(),/версия 1/);
    assert.match(await quantityPanel.innerText(),/Количество подтвердил/);
    assert.equal(await quantityPanel.locator('form').count(),0);
    for(const width of [1440,390]){
      await page.setViewportSize({width,height:1000});
      await quantityPanel.locator('summary').first().click();
      await page.screenshot({path:join(output,`quantity-provenance-${width}.png`),fullPage:true});
      assert.ok(await quantityPanel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'provenance mobile overflow');
    }
    await page.reload();await page.waitForLoadState('networkidle');
    assert.deepEqual(snapshot(),beforeQuantityRead,'read/reload changed stock or receipts');
    await page.setViewportSize({width:1440,height:1000});
    evidence.quantityProvenance=true;step('quantity provenance: separate damage and shortage, responsive and read-only');
    await go('/sales');await page.locator('details.create-disclosure > summary').click();
    f=page.locator('form').filter({has:page.locator('select[name="customer_id"]')});
    await fill(f,{customer_id:refs.customer,warehouse_id:refs.warehouse,planned_shipment_date:date(1),currency_id:refs.eur});
    await submit(f,'Создать заказ');
    const sale=new URL(page.url()).pathname.split('/').at(-1);assert.match(sale,/^[0-9a-f-]{36}$/);
    await go(`/sales/${sale}?tab=items`);
    f=buttonForm('Добавить');
    await fill(f,{product_id:refs.a,quantity:7,uom:'box',unit_price:50,price_reason:'Синтетическая цена браузерной проверки',required_shelf_life_pct:60});await submit(f,'Добавить');
    await go(`/sales/${sale}?tab=shipping`);
    await submit(buttonForm('Резервировать по FEFO'),'Резервировать по FEFO');
    await go(`/sales/${sale}?tab=shipping`);
    await submit(buttonForm('Резервировать по FEFO'),'Резервировать по FEFO');
    assert.equal(snapshot().reserved,70);
    await go(`/sales/${sale}?tab=main`);
    // The first batch intentionally needs a shelf-life guarantee; since 202611180100 the form shows the actual reason.
    await assert.rejects(()=>submit(buttonForm('Подтвердить заказ'),'Подтвердить заказ'),/error: ОСГ ниже требования клиента/);
    assert.equal(q(`select to_jsonb(status) from public.sales where id='${sale}';`),'reserved');
    assert.ok(q(`select min(remaining_shelf_life_pct) from public.inventory_reservations r join public.sale_items i on i.id=r.sale_item_id where i.sale_id='${sale}' and r.status='active';`)<60);
    await go(`/sales/${sale}?tab=documents`);await page.locator('a.todo-row').filter({hasText:'Гарантийное письмо'}).first().click();await page.locator('.doc-drawer').waitFor();
    await submit(buttonForm('Проверить ОСГ и подготовить письмо'),'Проверить ОСГ и подготовить письмо');
    await go(`/sales/${sale}?tab=documents`);await page.locator('a.todo-row').filter({hasText:'Гарантийное письмо'}).first().click();await page.locator('.doc-drawer').waitFor();
    await submit(buttonForm('Утвердить'),'Утвердить');
    await go(`/sales/${sale}?tab=main`);await submit(buttonForm('Подтвердить заказ'),'Подтвердить заказ');
    checkpoint('reserved',{stock:{piece:147},reserved:70,movements:3,receipts:2});
    // The same list in the other sections (22.12.2026): a file added in place, its term, the order's own file.
    const pdf=name=>({name,mimeType:'application/pdf',buffer:Buffer.from(`%PDF-1.4\n% ${name}\n%%EOF\n`)});
    await go(`/products/${refs.a}?tab=documents`);await page.getByRole('link',{name:'+ Добавить',exact:true}).click();
    await page.locator('.doc-drawer input[type="file"]').setInputFiles(pdf('Synthetic certificate.pdf'));
    await page.locator('.doc-drawer').getByRole('button',{name:'Загрузить отмеченные (1)',exact:true}).waitFor();
    // Next names a loopback server «localhost», so its same-origin check refuses the browser's own request to 127.0.0.1
    // (a real host has one name). The same request goes out with the name the server knows and the session of the page.
    const uploaded=await context.request.post(`${base}/api/documents/upload`,{headers:{origin:base.replace('127.0.0.1','localhost')},multipart:{file:pdf('Synthetic certificate.pdf'),
      document_type_id:await page.locator('.doc-drawer .bulk-upload-table select').inputValue(),title:'Synthetic certificate',link_primary:`product:${refs.a}`}});
    assert.deepEqual([uploaded.status(),(await uploaded.json()).ok],[200,true]);
    const certificate=q(`select to_jsonb(document_id) from public.document_links where entity_type='product' and entity_id='${refs.a}' and removed_at is null;`);
    await go(`/documents/${certificate}`);await page.locator('.document-page .doc-card-edit>summary').click();
    f=page.locator('.document-page form').filter({has:page.locator('[name="valid_until"]')});await fill(f,{valid_until:'2020-01-31'});await submit(f,'Сохранить');
    await go(`/products/${refs.a}?tab=documents`);const late=page.locator(`a.todo-need[data-document="${certificate}"]`);await late.waitFor();
    assert.match(await late.innerText(),/Обновить/);await page.screenshot({path:join(output,'product-documents-1440.png'),fullPage:true});
    await go('/documents?view=attention');await page.locator('details.journal-shelf[open]').filter({hasText:'Товары'}).locator('a.todo-row').first().waitFor();
    await go(`/sales/${sale}?tab=documents`);await page.getByRole('link',{name:'+ Добавить',exact:true}).click();
    f=page.locator('.doc-drawer form').filter({has:page.locator('[name="document_type_id"]')});await f.locator('input[type="file"]').setInputFiles(pdf('Synthetic waybill.pdf'));
    await f.locator('[name="document_number"]').fill('W-1');await submit(f,'Прикрепить к заказу');
    assert.equal(await page.locator('.doc-drawer').count(),0,'the form closes once the file is attached');
    await page.getByRole('button',{name:/Готово: 1/}).click();await page.locator('.todo-row').filter({hasText:'W-1'}).waitFor();
    for(const [width,name] of [[1440,'sale-documents-1440'],[390,'sale-documents-390']]){await page.setViewportSize({width,height:900});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`no sideways scroll at ${width}`);await page.screenshot({path:join(output,`${name}.png`),fullPage:true});}
    await page.setViewportSize({width:1440,height:1000});evidence.documentsEverywhere=true;
    step('documents of a product and an order: added in place, an expired one is to do, the letter and the file in one list');
    await go('/inventory/movements');await page.locator('details.create-disclosure > summary').click();
    f=buttonForm('Создать черновик');
    await fill(f,{operation_type:'transfer',from_warehouse_id:refs.warehouse,to_warehouse_id:refs.warehouse2,
      reference:'BROWSER-TRANSFER',reason:'Synthetic own warehouse transfer',performed_by_name:'Synthetic Receiver'});
    await submit(f,'Создать черновик');
    const movement=new URL(page.url()).pathname.split('/').at(-1);
    await go(`/inventory/movements/${movement}?tab=items`);
    f=buttonForm('Добавить строку');
    const balance=await f.locator('select[name="source_balance_id"] option').filter({hasText:'990002'}).getAttribute('value');
    assert.ok(balance);await fill(f,{source_balance_id:balance,quantity:10});await submit(f,'Добавить строку');
    await go(`/inventory/movements/${movement}`);await submit(buttonForm('Провести документ'),'Провести документ');
    checkpoint('transferred',{stock:{piece:147},reserved:70,movements:5,receipts:2});
    assert.deepEqual(provenance(),receivedBatches);
    await go(`/sales/${sale}?tab=shipping`);
    // Two real tabs submit the same server action with the same session.
    const second=await context.newPage();await second.goto(page.url());await second.waitForLoadState('networkidle');
    const post=async p=>{const [response]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().startsWith(base)),
      p.getByRole('button',{name:'Отгрузить заказ полностью',exact:true}).click()]);
      assert.ok(response.status()<400);const redirect=response.headers()['x-action-redirect']?.split(';')[0]??response.headers().location;
      if(redirect)await p.waitForURL(new URL(redirect,base).href);await p.waitForLoadState('networkidle');
      assert.equal(new URL(p.url()).searchParams.has('error'),false);};
    await Promise.all([post(page),post(second)]);await second.close();
    assert.equal(q(`select to_jsonb(status) from public.sales where id='${sale}';`),'shipped');
    checkpoint('shipped',{stock:{piece:77},reserved:0,movements:7,receipts:2});evidence.twoTabWrites=true;
    // Search of the registers (docs/list-search.md); Back from the order returns to the same row.
    const searchField=name=>page.getByRole('searchbox',{name,exact:true});
    const saleNumber=q(`select to_jsonb(sale_number) from public.sales where id='${sale}';`),orderRow=page.locator('.list-search .reference-row');
    await go('/sales');await searchField('Найти заказ').fill(saleNumber.toLowerCase());
    await orderRow.filter({hasText:'Отгружен'}).waitFor();assert.equal(await orderRow.count(),1);
    await orderRow.click();await page.waitForURL(url=>url.pathname===`/sales/${sale}`);await page.goBack();
    await orderRow.filter({hasText:saleNumber}).waitFor();assert.equal(await orderRow.count(),1);
    assert.equal(await searchField('Найти заказ').inputValue(),saleNumber.toLowerCase());
    await go('/inventory');await searchField('Найти остаток').fill('990001');
    const stockRows=page.locator('.list-search tbody tr');await stockRows.first().waitFor();
    assert.ok((await stockRows.allInnerTexts()).every(text=>text.includes('990001')));
    for(const [path,name] of [['/counterparties','Найти покупателя'],['/suppliers','Найти поставщика'],['/finance/receivables','Найти покупателя']]){await go(path);await searchField(name).waitFor();}
    step('registers searched, Back keeps the search');
    await go(`/sales/${sale}?tab=returns`);
    f=page.locator('form.customer-return-form');
    const returnRow=f.locator('tbody tr').filter({hasText:'BROWSER-0-990001'});
    await returnRow.locator('input[name^="qty_"]').fill('1');
    await returnRow.locator('select').selectOption('refused');await fill(f,{reason:'Synthetic unopened box'});
    await submit(f,'Оформить возврат');
    await go(`/sales/${sale}?tab=returns`);
    f=page.locator('form.customer-return-decision');
    await fill(f,{decision:'restock',note:'Synthetic inspection: intact'});await submit(f,'Принять решение');
    checkpoint('returned',{stock:{piece:77,box:1},reserved:0,movements:8,receipts:2});
    assert.deepEqual(provenance(),receivedBatches);
    // Created confirmed (owner 20.12.2026: no drafts).
    await go(`/finance?shipment=${shipment}&panel=new`);f=buttonForm('Создать расход');
    await fill(f,{shipment_id:shipment,expense_type:'transport',amount:50,currency_id:refs.eur,notes:'Synthetic actual freight'});
    await submit(f,'Создать расход');
    // The list of things to do (docs/finance-costing.md): one thing leads to the next one — the last expense to the landed
    // cost, the calculation to its approval, the approval to the payment. The currency of the cost is folded.
    const inEuro=async form=>{await form.getByText('Другая валюта себестоимости',{exact:true}).click();await fill(form,{target_currency_id:refs.eur});};
    await go(`/finance?shipment=${shipment}`);await page.locator('.job-row').filter({hasText:'Распределить'}).click();await page.locator('.doc-drawer').waitFor();
    f=buttonForm('Распределить');await f.getByRole('radio',{name:'По количеству'}).check();await inEuro(f);await submit(f,'Распределить');
    assert.equal(new URL(page.url()).searchParams.get('cost'),shipment,'the last expense leads to the landed cost');
    f=buttonForm('Рассчитать себестоимость');await inEuro(f);await submit(f,'Рассчитать себестоимость');
    await page.locator('.cost-units tbody tr').first().waitFor();await page.locator('.cost-declarations li').first().waitFor();
    await submit(buttonForm('Всё верно, утвердить'),'Всё верно, утвердить');
    assert.equal(new URL(page.url()).searchParams.get('expense'),expenseOf(shipment),'the approval leads to the payment');
    await page.locator('.doc-drawer').getByRole('button',{name:'Отметить оплату',exact:true}).waitFor();
    const costs=q(`select jsonb_build_object('goods',goods_total,'expenses',expenses_total,'total',landed_total,'status',status) from public.cost_calculations where shipment_id='${shipment}' order by version_number desc limit 1;`);
    assert.deepEqual(costs,{goods:346,expenses:50,total:396,status:'approved'});evidence.cost=costs;step('expense and costing approved through forms');
    // A bank's rate by hand (docs/national-bank-rates.md): it is in the days of the panel and in a sum on the date.
    await go('/finance');await page.locator('.rate-bar').click();await page.locator('.doc-drawer').waitFor();
    await page.getByText('Внести курс вручную',{exact:true}).click();f=buttonForm('Сохранить курс');
    await fill(f,{base_currency_id:refs.eur,rate:505.4,source_name:'Synthetic bank'});await submit(f,'Сохранить курс');
    assert.deepEqual(q(`select jsonb_agg(jsonb_build_object('rate',r.rate,'source',r.source,'name',r.source_name)) from public.exchange_rates r join public.currencies c on c.id=r.quote_currency_id and c.code='KZT' where r.base_currency_id='${refs.eur}' and r.source='bank';`),[{rate:505.4,source:'bank',name:'Synthetic bank'}]);
    await page.locator('.rate-days').getByText('банк 505,40').waitFor();
    assert.match((await page.locator('.rate-count [role=status]').innerText()).replace(/\s+/g,' '),/^5 054 000 ₸ По курсу банка 505,40\./);step('rate of a bank entered and used on the date');
    // The bank (docs/bank-screen.md): two synthetic payments; a decision opens the next one, a mark is taken back.
    assert.equal(q(`with i as (insert into public.bank_statement_imports(file_name,file_sha256,currency_id,imported_by) values('synthetic.txt',repeat('b',64),'${refs.eur}','${refs.user}') returning id),
      l as (insert into public.bank_statement_lines(import_id,line_key,doc_number,doc_date,amount,currency_id,payer_name,purpose)
        select i.id,'browser-bank-'||n,n::text,private.business_today()-n,100+n,'${refs.eur}','Synthetic payer '||n,'Synthetic payment '||n from i,generate_series(1,2) n returning 1) select to_jsonb(count(*)) from l;`),2);
    const payment=page.locator('.bank-card'),bankLines=()=>q(`select jsonb_object_agg(doc_number,status) from public.bank_statement_lines where line_key like 'browser-bank-%';`);
    const buyer=q(`select to_jsonb(coalesce(nullif(short_name,''),legal_name)) from public.counterparties where id='${refs.customer}';`);
    await go('/finance/bank');await payment.getByText('Synthetic payment 1',{exact:true}).waitFor();
    await payment.getByRole('searchbox',{name:'Найти покупателя'}).fill(buyer);
    await payment.locator('.bank-find li button').filter({hasText:buyer}).first().click();
    await submit(payment,'Разнести на этого покупателя');
    await payment.getByText('Synthetic payment 2',{exact:true}).waitFor();
    await payment.getByText('Это не оплата покупателя',{exact:true}).click();
    await payment.locator('input[name="note"]').fill('Synthetic own transfer');await submit(payment,'Отметить');
    await page.getByText('✓ Все платежи разобраны',{exact:true}).waitFor();assert.deepEqual(bankLines(),{1:'matched',2:'ignored'});
    await page.locator('.list-chip').filter({hasText:'Разобрано'}).click();await page.locator('.bank-row').filter({hasText:'Synthetic payer 2'}).click();
    await submit(payment,'Отменить решение');await payment.getByText('Synthetic payment 2',{exact:true}).waitFor();
    assert.deepEqual(bankLines(),{1:'matched',2:'unmatched'});step('bank payments decided one after another');
    const unfinished=()=>q(`select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'code',s.code) order by s.sequence_order,r.id),'[]') from public.shipment_stage_runs r join public.shipment_stages s on s.id=r.stage_id where r.shipment_id='${shipment}' and r.status not in('completed','skipped','not_applicable');`);
    for(const run of unfinished()){
      await go(`/shipments/${shipment}?tab=stages`);f=formWith('run_id',run.id);
      await fill(f,{status:'completed',reason:'Synthetic historical stage verified'});await submit(f,'Сохранить');
    }
    assert.equal(q(`select to_jsonb(status) from public.shipments where id='${shipment}';`),'closed');
    await go(`/shipments/${shipment}?tab=stages`);
    f=buttonForm('Открыть повторно');await fill(f,{reason:'Synthetic correction with auditable reason'});await submit(f,'Открыть повторно');
    assert.notEqual(q(`select to_jsonb(status) from public.shipments where id='${shipment}';`),'closed');
    for(const run of unfinished()){
      await go(`/shipments/${shipment}?tab=stages`);f=formWith('run_id',run.id);
      await fill(f,{status:'completed',reason:'Synthetic reclosure after verification'});await submit(f,'Сохранить');
    }
    checkpoint('closed',{stock:{piece:77,box:1},reserved:0,movements:8,receipts:2});
    assert.equal(q(`select to_jsonb(status) from public.shipments where id='${shipment}';`),'closed');
    await go(`/shipments/${shipment}/report`);
    for(const width of [1440,390]){
      await page.setViewportSize({width,height:1000});await page.screenshot({path:join(output,`full-cycle-report-${width}.png`),fullPage:true});
      assert.match(await page.locator('body').innerText(),/Итог поставки/i);
      assert.match(await page.locator('body').innerText(),/396(?:[,.]00)?\s*EUR/);
    }
    await page.reload();await page.waitForLoadState('networkidle');assert.deepEqual(snapshot(),{
      stock:{piece:77,box:1},reserved:0,movements:8,receipts:2});
    const restrictedContext=await browser.newContext();
    const restrictedPage=await restrictedContext.newPage();
    await restrictedPage.goto(base+'/login');
    await restrictedPage.locator('[name="email"]').fill(restrictedEmail);await restrictedPage.locator('[name="password"]').fill(password);
    await restrictedPage.getByRole('button',{name:'Войти',exact:true}).click();
    await restrictedPage.waitForURL(base+'/');
    await restrictedPage.goto(`${base}/shipments/${shipment}/report`);await restrictedPage.waitForLoadState('networkidle');
    const restrictedText=await restrictedPage.locator('body').innerText();
    assert.match(restrictedText,/Нет доступа|нет прав/i);
    assert.doesNotMatch(restrictedText,/396(?:[,.]00)?\s*EUR/);
    await restrictedPage.goto(`${base}/shipments/${shipment}?tab=documents`);await restrictedPage.waitForLoadState('networkidle');
    assert.equal(await restrictedPage.getByRole('button',{name:'Всё верно',exact:true}).count(),0);
    assert.equal(await restrictedPage.locator('.todo-row').count(),0);
    assert.equal(await restrictedPage.getByText('MANUAL-ORDER-VERIFIED',{exact:true}).count(),0);
    await restrictedPage.screenshot({path:join(output,'restricted-user.png'),fullPage:true});
    await restrictedPage.goto(`${base}/shipments/prepare?shipment=${shipment}`);await restrictedPage.waitForLoadState('networkidle');
    assert.match(await restrictedPage.locator('body').innerText(),/Проект или источники недоступны/);
    assert.equal(await restrictedPage.locator('.historical-card').count(),0);
    await restrictedPage.goto(`${base}/shipments/${shipment}?tab=quantities`);await restrictedPage.waitForLoadState('networkidle');
    const restrictedQuantities=restrictedPage.getByRole('region',{name:'Откуда взялось количество',exact:true});
    assert.match(await restrictedQuantities.innerText(),/Источник не зафиксирован/);
    assert.equal(await restrictedQuantities.locator('a[href^="/documents/"]').count(),0);
    assert.doesNotMatch(await restrictedQuantities.innerText(),/MANUAL-ORDER-VERIFIED/);
    await restrictedPage.screenshot({path:join(output,'quantity-provenance-restricted.png'),fullPage:true});
    await restrictedContext.close();evidence.permissionBoundary=true;step('independent restricted session hides documents and purchase cost');
    // A second, separate purchase proves the owner's paid-quantity rule through forms too.
    await go('/shipments');await page.locator('details.create-disclosure > summary').click();
    f=page.locator('form.shipment-form');await fill(f,{project_code:'BROWSER-PAID-100-98',supplier_id:refs.supplier,
      route_id:refs.route,warehouse_id:refs.warehouse,currency_id:refs.eur});await submit(f,'Создать поставку');
    const paidShipment=new URL(page.url()).pathname.split('/').at(-1);assert.match(paidShipment,/^[0-9a-f-]{36}$/);
    await go(`/shipments/${paidShipment}?tab=items`);await page.locator('details.shipment-add-item > summary').click();f=buttonForm('Добавить');
    await fill(f,{product_id:refs.costProduct,ordered_quantity:100,unit_price:10});await submit(f,'Добавить');
    await go(`/shipments/${paidShipment}?tab=delivery`);await page.locator('details.transport-add > summary').click();
    f=page.locator('details.transport-add form');await fill(f,{vehicle_plate:'COST-100',driver_name:'Synthetic Cost Driver'});
    await submit(f,'Добавить автомобиль');
    const paidVehicle=q(`select to_jsonb(id) from public.shipment_transports where shipment_id='${paidShipment}';`);
    await go(`/shipments/${paidShipment}?tab=items`);
    await page.locator('details.item-line > summary').first().click();
    f=page.locator('details.item-line[open] form.allocation-form');await fill(f,{transport_id:paidVehicle,quantity:100});await submit(f,'Распределить');
    for(const status of ['in_transit','arrived']){
      await go(`/shipments/${paidShipment}?tab=delivery`);
      f=formWith('transport_id',paidVehicle).filter({has:page.locator('select[name="status"]')});
      await fill(f,{status});await submit(f,'Сохранить');
    }
    await go(`/shipments/${paidShipment}/receiving?transport=${paidVehicle}`);f=page.locator('form.receiving-form');
    await fill(f,{accepted_quantity:98,damaged_quantity:0,batch_number:'BROWSER-PAID-98',
      manufacture_date:date(-30),expiry_date:date(370),discrepancy_reason:'Synthetic shortfall of two units',performed_by_name:'Synthetic Receiver'});
    await submit(f,'Завершить приёмку');
    // Created confirmed (owner 20.12.2026: no drafts).
    await go(`/finance?shipment=${paidShipment}&panel=new`);f=buttonForm('Создать расход');
    await fill(f,{shipment_id:paidShipment,expense_type:'goods_cost',amount:1000,currency_id:refs.eur,notes:'Synthetic paid 100 at 10'});
    await submit(f,'Создать расход');
    await go(`/finance?shipment=${paidShipment}&expense=${expenseOf(paidShipment)}`);f=buttonForm('Распределить');
    // What the product will get, in tenge by the bank's rate entered above: 1 000 × 505,40.
    assert.match((await f.locator('.spread-parts li').innerText()).replace(/\s+/g,' '),/505 400 ₸$/);
    await f.getByRole('radio',{name:'По количеству'}).check();await inEuro(f);await submit(f,'Распределить');
    await go(`/finance?shipment=${paidShipment}&expense=${expenseOf(paidShipment)}`);await submit(buttonForm('Отметить оплату'),'Отметить оплату');
    await go(`/finance?cost=${paidShipment}`);f=buttonForm('Рассчитать себестоимость');await inEuro(f);await submit(f,'Рассчитать себестоимость');
    const paidCost=q(`select jsonb_build_object('goods',i.goods_amount,'received',i.quantity,'basis',i.cost_quantity,'unitCost',i.unit_landed_cost)
      from public.cost_calculation_items i join public.cost_calculations c on c.id=i.calculation_id where c.shipment_id='${paidShipment}';`);
    assert.deepEqual(paidCost,{goods:1000,received:98,basis:100,unitCost:10});
    evidence.paidQuantityRule=paidCost;step('paid 100 received 98 keeps unit cost 10 through forms');
    await page.screenshot({path:join(output,'paid-quantity-cost.png'),fullPage:true});
    // Same authenticated stack, same synthetic folder and existing document matching.
    // Preparation writes only a draft, even for the already closed shipment.
    const preparationBefore=q(`select jsonb_build_object('items',(select jsonb_agg(to_jsonb(i) order by i.id) from public.shipment_items i where shipment_id='${shipment}'),
      'sources',(select jsonb_agg(to_jsonb(e) order by e.id) from public.shipment_source_extractions e where shipment_id='${shipment}'),
      'movements',(select count(*) from public.inventory_movements),'expenses',(select count(*) from public.expenses),'documents',(select count(*) from public.documents));`);
    await go(`/shipments/prepare?shipment=${shipment}`);
    await page.getByRole('heading',{name:'Подготовка исторической поставки',exact:true}).waitFor();
    assert.ok(await page.locator('.historical-card').count()>0);
    await page.getByLabel('Назначение проекта',{exact:true}).selectOption('true');
    await page.locator('.historical-card select').first().selectOption('procurement');
    await page.locator('.historical-card select').nth(1).selectOption('original');
    await submit(buttonForm('Сохранить черновик'),'Сохранить черновик');
    const draft=new URL(page.url()).searchParams.get('draft');assert.match(draft,/^[a-f0-9-]{36}$/);
    const saved=q(`select jsonb_build_object('revision',revision,'choices',choices,'prepare_new',prepare_new) from public.historical_shipment_drafts where id='${draft}';`);
    assert.equal(saved.prepare_new,true);assert.equal(saved.choices[0].group,'procurement');
    await page.reload();await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('.historical-card select').first().inputValue(),'procurement');
    await submit(buttonForm('Сохранить черновик'),'Сохранить черновик');
    assert.equal(q(`select to_jsonb(revision) from public.historical_shipment_drafts where id='${draft}';`),saved.revision);
    await go(`/shipments/prepare?shipment=${shipment}&draft=${draft}`);
    for(const width of [1440,390]){
      await page.setViewportSize({width,height:1000});
      await page.getByRole('button',{name:'2. Источники значений',exact:true}).click();
      await page.getByRole('link',{name:'Источник строки',exact:true}).first().waitFor({state:'visible'});
      assert.ok(await page.getByRole('link',{name:'Источник строки',exact:true}).count()>0,'Existing parsed invoice/packing rows must be visible');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await page.screenshot({path:join(output,`preparation-${width}.png`),fullPage:true});
    }
    const reopened=await context.newPage();await reopened.goto(`${base}/shipments/prepare?shipment=${shipment}&draft=${draft}`);
    await reopened.getByRole('heading',{name:'Подготовка исторической поставки',exact:true}).waitFor();
    assert.equal(await reopened.locator('.historical-card select').first().inputValue(),'procurement');await reopened.close();
    assert.deepEqual(q(`select jsonb_build_object('items',(select jsonb_agg(to_jsonb(i) order by i.id) from public.shipment_items i where shipment_id='${shipment}'),
      'sources',(select jsonb_agg(to_jsonb(e) order by e.id) from public.shipment_source_extractions e where shipment_id='${shipment}'),
      'movements',(select count(*) from public.inventory_movements),'expenses',(select count(*) from public.expenses),'documents',(select count(*) from public.documents));`),preparationBefore);
    evidence.historicalPreparation=true;step('preparation draft persisted, reopened, replayed without business writes');
    evidence.fullBrowserE2E=true;step('closed report and refresh verified');return evidence;
  }catch(error){
    writeFileSync(join(output,'browser-progress.json'),JSON.stringify(evidence,null,2));
    writeFileSync(join(output,'browser-failure.txt'),`URL: ${page.url()}\n${error.stack}\n\n${await page.locator('body').innerText().catch(()=>'(no page)')}`);
    await page.screenshot({path:join(output,'browser-failure.png'),fullPage:true}).catch(()=>{});
    throw error;
  }finally{clearTimeout(scenarioTimeout);await context.close();await browser.close();}
}
