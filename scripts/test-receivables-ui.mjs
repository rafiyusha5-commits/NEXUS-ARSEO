// Actual React component + synthetic Server Actions. All external requests blocked. Does not start Nexus/Supabase.
// node scripts/test-receivables-ui.mjs <path-to-playwright> [screenshot-directory]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp,readFile,mkdir,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve,join,dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'), req=createRequire(join(root,'package.json'));
const {chromium}=req(process.argv[2]||'playwright');
const bundle=req('next/dist/compiled/webpack/webpack');
const output=await mkdtemp(join(tmpdir(),'nexus-import-ui-'));
let browser,server;
try {
 await new Promise((done,fail)=>bundle.webpack({mode:'development',devtool:false,entry:join(root,'tests/finance/import-preview.browser.tsx'),
  output:{path:output,filename:'app.js'},resolve:{extensions:['.tsx','.ts','.js'],alias:{'@':join(root,'src'),
   [join(root,'src/app/finance/receivables/import-actions')]:join(root,'tests/finance/import-preview.mock.ts'),
   [join(root,'src/app/finance/bank/actions')]:join(root,'tests/finance/bank-statement-pdf.mock.ts'),'next/navigation$':join(root,'tests/ui/next-navigation.mock.ts')}},
  module:{rules:[{test:/\.tsx?$/,exclude:/node_modules/,use:join(root,'scripts/test-tsx-loader.mjs')}]},
 },(error,stats)=>error||stats.hasErrors()?fail(error||new Error(stats.toString({all:false,errors:true}))):done()));
 const js=await readFile(join(output,'app.js')),css=(await readFile(join(root,'src/app/globals.css'),'utf8')).replace(/@import[^;]+;/g,'');
 server=createServer((request,response)=>{if(request.url==='/app.js'){response.setHeader('Content-Type','text/javascript');response.end(js);}else response.end(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}body{margin:0;padding:16px;font-family:sans-serif}main{max-width:1100px;margin:auto}</style><main id="root"></main><script src="/app.js"></script></html>`);});
 await new Promise(done=>server.listen(0,'127.0.0.1',done));const url=`http://127.0.0.1:${server.address().port}`;
 browser=await chromium.launch({headless:true});
 for(const width of [1440,390]) {
  const page=await browser.newPage({viewport:{width,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
  await page.goto(url);
  await page.getByRole('button',{name:'Проверить с базой / обновить варианты'}).click();
  const confirm=page.getByRole('button',{name:'Подтвердить загрузку'});
  assert.equal(await confirm.isDisabled(),true);
  assert.equal(await page.locator('img').count(),0,'source HTML is rendered as text');
  await page.getByLabel('ID операции 1',{exact:true}).fill('SYNTH-STABLE-1');
  await page.getByLabel('Причина и основание решения').fill('Проверено по синтетическому реестру');
  assert.equal(await confirm.isDisabled(),true,'edits require renewed preview');
  await page.getByRole('button',{name:'Проверить с базой / обновить варианты'}).click();
  await page.getByText('Новая строка',{exact:true}).waitFor();assert.equal(await confirm.isDisabled(),false);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth).map(e=>[e.tagName,e.className,e.getBoundingClientRect().width]).slice(0,15))));
  if(process.argv[3]) {await mkdir(resolve(process.argv[3]),{recursive:true});await page.screenshot({path:resolve(process.argv[3],`import-${width}.png`),fullPage:true});}
  await confirm.click();await page.getByText('Синтетический пакет подтверждён один раз',{exact:true}).waitFor();
  assert.equal(await confirm.isDisabled(),true,'completed request cannot be clicked again');assert.deepEqual(errors,[]);
  console.log(`PASS import UI ${width}px: edits, re-preview, explicit confirm, HTML escaping, no page overflow`);await page.close();
  // A bank statement as PDF (202612071000): read on the (synthetic) server, checked against the bank's totals, own
  // payments marked, payments out listed and not loaded, the preview needs no manual ID.
  const statement=await browser.newPage({viewport:{width,height:1000}});const statementErrors=[];statement.on('pageerror',e=>statementErrors.push(e.message));
  await statement.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
  await statement.goto(`${url}/?statement`);
  await statement.getByLabel('Выписка: PDF Alatau City Bank или файл для 1С (kl_to_1c.txt)').setInputFiles({name:'statement.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 synthetic')});
  await statement.getByText('Сверено с итогами банка: прочитаны все операции (3 операции), обороты и остатки сходятся.',{exact:false}).waitFor();
  assert.equal(await statement.getByText('Alatau City Bank',{exact:true}).count(),1);
  assert.equal(await statement.getByText('свои счета, не покупатель',{exact:false}).count(),1,'the deposit from the owner is marked');
  assert.equal(await statement.getByText('ИП Синтетический перевозчик',{exact:false}).count(),1,'payments out are listed');
  assert.equal(await statement.locator('b').count(),0,'purpose is rendered as text');
  assert.equal(await statement.getByLabel('Валюта счёта').inputValue(),'KZT','currency from the statement');
  // Payments out are loaded on their own click (202612071100); loading pays nothing.
  const loadOut=statement.getByRole('button',{name:'Загрузить списания (1) для разнесения'});
  await loadOut.click();await statement.getByText('Списаний загружено: 1.',{exact:false}).waitFor();
  assert.equal(await loadOut.isDisabled(),true,'loaded once');
  await statement.getByRole('button',{name:'Проверить с базой / обновить варианты'}).click();
  await statement.getByText('свои счета — будет отмечен «не покупатель»',{exact:true}).waitFor();
  assert.equal(await statement.getByLabel('ID операции 1',{exact:true}).count(),0,'no manual ID for the statement\'s own identity');
  assert.equal(await statement.getByRole('button',{name:'Подтвердить загрузку'}).isDisabled(),false);
  assert.equal(await statement.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'no page overflow');
  if(process.argv[3]) await statement.screenshot({path:resolve(process.argv[3],`statement-${width}.png`),fullPage:true});
  assert.deepEqual(statementErrors,[]);
  console.log(`PASS statement UI ${width}px: PDF summary, totals check, own payments, payments out loaded on a click, no manual ID, no page overflow`);await statement.close();
  // Payments out waiting for a decision (202612071100).
  const out=await browser.newPage({viewport:{width,height:1000}});const outErrors=[];out.on('pageerror',e=>outErrors.push(e.message));
  await out.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
  await out.goto(`${url}/?outgoing`);
  await out.getByRole('heading',{name:'Списания',exact:true}).waitFor();
  assert.equal(await out.getByText('Уже внесена оплата',{exact:false}).count(),1,'the payment entered by hand is offered first');
  assert.equal(await out.getByText('номер 41 есть в назначении, сумма равна остатку',{exact:true}).count(),1,'why the invoice is proposed');
  assert.equal(await out.getByRole('button',{name:'Внести оплату'}).count(),1,'only an expense that fits can be paid');
  assert.equal(await out.getByText('списание больше остатка — только как аванс',{exact:true}).count(),1);
  assert.equal(await out.getByText('Получателя с этим БИН нет в справочнике',{exact:false}).count(),1);
  assert.equal(await out.getByRole('button',{name:'Внести как аванс'}).count(),1,'an advance only to a known recipient');
  assert.equal(await out.locator('b').count(),0,'purpose is rendered as text');
  await out.getByRole('button',{name:'Связать'}).click();await out.getByText('link:line-1:pay-1',{exact:true}).waitFor();
  await out.getByRole('button',{name:'Внести оплату'}).click();await out.getByText('pay:line-1:exp-41',{exact:true}).waitFor();
  assert.equal(await out.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,JSON.stringify(await out.evaluate(()=>[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth).map(e=>[e.tagName,e.className]).slice(0,8))));
  if(process.argv[3]) await out.screenshot({path:resolve(process.argv[3],`outgoing-${width}.png`),fullPage:true});
  assert.deepEqual(outErrors,[]);
  console.log(`PASS outgoing UI ${width}px: link first, reasons, pay only what fits, unknown recipient, actions sent, no page overflow`);await out.close();
 }
} finally {await browser?.close();if(server)await new Promise(done=>server.close(done));await rm(output,{recursive:true,force:true});}
