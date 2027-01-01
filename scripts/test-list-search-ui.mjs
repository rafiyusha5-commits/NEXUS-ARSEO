// The search of the six registers (owner decision of 23.12.2026, docs/list-search.md): orders, stock, customers, suppliers,
// receivables, payables. The real pages over synthetic rows: the field, the filters, the address, Back from a card,
// more than a thousand orders, forms of the stock folded. Chromium, computer and phone, light and dark.
// Usage: node scripts/test-list-search-ui.mjs [playwright module] [screenshot folder]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const { chromium } = require(process.argv[2] || 'playwright');
const { webpack } = require('next/dist/compiled/webpack/webpack');
const output = await mkdtemp(join(tmpdir(), 'nexus-list-search-ui-'));
const mock = name => join(root, 'tests/ui', name);
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/list-search.browser.tsx'), output: { path: output, filename: 'app.js' },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) }),
      new webpack.NormalModuleReplacementPlugin(/^\.\/actions$/, mock('nothing.mock.tsx'))],
    resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { 'server-only$': mock('nothing.mock.tsx'), 'next/link$': mock('next-link.mock.tsx'), 'next/navigation$': mock('next-navigation-address.mock.ts'),
      '@/lib/auth/access$': mock('access-data.mock.ts'), '@/components/app-sidebar$': mock('nothing.mock.tsx'), '@/components/sales/historical-sale-form$': mock('nothing.mock.tsx'),
      '@/components/finance/opening-balance-import$': mock('nothing.mock.tsx'), '@': join(root, 'src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: join(root, 'scripts/test-tsx-loader.mjs') }] },
  }, (error, stats) => error || stats.hasErrors() ? fail(error || Error(stats.toString({ all: false, errors: true }))) : done()));
  const js = await readFile(join(output, 'app.js'));
  const css = (await readFile(join(root, 'src/app/globals.css'), 'utf8')).replace(/@import[^;]+;/g, '');
  const font = await readFile(join(root, 'src/app/fonts/GolosText-Variable.ttf'));
  const fonts = '@font-face{font-family:FixtureBody;src:url(/font.ttf);font-weight:400 700}:root{--font-body:FixtureBody;--font-display:FixtureBody}*{box-sizing:border-box}body{font-family:FixtureBody,sans-serif;margin:0}.app-shell{display:block!important}a{color:inherit;text-decoration:inherit}';
  server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const theme = /theme=dark/.test(request.headers.cookie ?? '') ? 'dark' : 'light';
    if (request.url === '/font.ttf') { response.setHeader('Content-Type', 'font/ttf'); response.end(font); }
    else if (request.url === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(js); }
    else { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(`<!doctype html><html lang="ru" data-theme="${theme}"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${fonts}${css}</style><body><div id="root"></div><script src="/app.js"></script></body></html>`); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  for (const [width, height, theme] of [[1280, 900, 'light'], [1280, 900, 'dark'], [390, 844, 'light'], [360, 740, 'dark']]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    await context.addCookies([{ name: 'theme', value: theme, url }]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    const shot = async name => { if (process.argv[3]) { await mkdir(resolve(process.argv[3]), { recursive: true }); await page.screenshot({ path: join(resolve(process.argv[3]), `list-search-${name}-${width}-${theme}.png`) }); } };
    const fits = async what => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px: ${what} fits the screen`);
    const status = page.locator('.list-search [role=status]'), links = page.locator('.list-search .reference-row'), lines = page.locator('.list-search tbody tr');
    const field = name => page.getByRole('searchbox', { name }), chip = name => page.locator('.list-chip').filter({ hasText: name });
    const address = () => { const at = new URL(page.url()); return decodeURIComponent(at.pathname + at.search); };
    const says = async text => { await page.waitForFunction(text => document.querySelector('.list-search [role=status] span')?.textContent.replace(/\s/g, ' ') === text, text).catch(async () => assert.equal(await status.locator('span').innerText(), text)); };
    const open = async path => { await page.goto(url + path); await field(/^Найти/).waitFor(); };

    // Orders: a hundred at a time, the first order of 1205 is found though it is behind the first thousand.
    await open('/sales');
    await says('1 205 заказов'); assert.equal(await links.count(), 100);
    await fits('orders'); await shot('orders');
    await page.getByRole('button', { name: 'Показать ещё 100' }).click();
    assert.equal(await links.count(), 200);
    await field('Найти заказ').fill('so-2026-0001');
    await says('Найдено: 1 из 1 205'); assert.match(await links.first().innerText(), /SO-2026-0001/);
    assert.equal(address(), '/sales?q=so-2026-0001');
    assert.equal(await page.locator('.list-more').count(), 0);
    // Words in any order, «ё» as «е», a filter together with the text.
    await field('Найти заказ').fill('трейд елочка');
    await says('Найдено: 402 из 1 205'); assert.equal(await links.count(), 100);
    await chip('Подтверждён').click();
    await says('Найдено: 3 из 1 205'); assert.equal(address(), '/sales?q=трейд+елочка&filter=confirmed');
    assert.equal(await chip('Подтверждён').getAttribute('aria-pressed'), 'true');
    await fits('found orders'); await shot('orders-found');
    // Back from a card returns to the same rows.
    await links.first().click();
    await page.getByRole('heading', { name: 'Карточка' }).waitFor();
    await page.goBack();
    await says('Найдено: 3 из 1 205'); assert.equal(await field('Найти заказ').inputValue(), 'трейд елочка');
    // The menu opens the same screen again: the search is over.
    await page.evaluate(() => history.pushState(null, '', '/sales'));
    await says('1 205 заказов'); assert.equal(await field('Найти заказ').inputValue(), '');
    await field('Найти заказ').fill('нет такого');
    await says('По запросу «нет такого» ничего не найдено'); assert.equal(await links.count(), 0);
    await shot('orders-nothing');
    await page.getByRole('button', { name: 'Показать все заказы' }).click();
    await says('1 205 заказов'); assert.equal(address(), '/sales');
    // The rest of a partly shipped order is found by the number of the order it came from.
    await field('Найти заказ').fill('остаток заказа 1195');
    await says('Найдено: 1 из 1 205'); assert.match(await links.first().innerText(), /SO-2026-1204/);

    // Stock: the operations are folded, the list is searched by product, batch, warehouse and place.
    await open('/inventory?page=2');
    await says('240 строк'); assert.equal(await lines.count(), 100);
    assert.equal(await page.getByRole('button', { name: 'Принять партию' }).isVisible(), false);
    await fits('stock'); await shot('stock');
    await field('Найти остаток').fill('печенье актобе ex-103');
    await says('Найдено: 6 из 240'); assert.equal(address(), '/inventory?q=печенье+актобе+ex-103');
    await field('Найти остаток').fill('lot-1007'); await says('Найдено: 1 из 240');
    assert.match((await lines.first().innerText()).replace(/\s+/g, ' '), /EX-107 .*LOT-1007 Получено 02\.12\.2026/);
    // Without a production date the percent says that it rests on the product card.
    assert.match((await lines.first().innerText()).replace(/\s+/g, ' '), /71\.5% (?!по сроку)/);
    await field('Найти остаток').fill('lot-1008'); await says('Найдено: 1 из 240');
    assert.match((await lines.first().innerText()).replace(/\s+/g, ' '), /71\.5% по сроку из карточки товара/);
    await field('Найти остаток').fill('');
    await chip('Просрочено').click(); await says('Найдено: 40 из 240');
    await page.locator('.list-search').scrollIntoViewIfNeeded(); await shot('stock-expired');
    await page.getByText('Принять, списать или заблокировать партию').click();
    assert.equal(await page.getByRole('button', { name: 'Принять партию' }).isVisible(), true);
    // Goods of a truck are received in the shipment: only the line without a truck can be registered by hand.
    assert.deepEqual(await page.locator('select[name=shipment_item_id] option:not([disabled])').allInnerTexts(), ['IMP-2026-0001 · EX-901 · Печенье']);
    await fits('operations'); await shot('stock-operations');
    // An operation that failed leaves its form open.
    await open('/inventory?error=Количество');
    assert.equal(await page.getByRole('button', { name: 'Списать по FIFO' }).isVisible(), true);

    // Customers and suppliers: by name, tax number, country.
    await open('/counterparties');
    await says('3 покупателя'); await field('Найти покупателя').fill('000000000002');
    await says('Найдено: 1 из 3'); assert.match(await links.first().innerText(), /Ёлочка Трейд/);
    await page.getByRole('button', { name: 'Показать всех покупателей' }).click();
    await chip('Приостановлен').click(); await says('Найдено: 1 из 3');
    await fits('customers'); await shot('customers');
    await open('/suppliers');
    await says('3 завода'); await field('Найти поставщика').fill('sweets'); await says('Найдено: 1 из 3');
    assert.match((await links.first().innerText()).replace(/\s+/g, ' '), /Example Sweets Oy .*1 товар /);
    await fits('suppliers'); await shot('suppliers');

    // Receivables: a customer with a debt in two currencies stays whole.
    await open('/finance/receivables');
    await says('3 покупателя'); assert.equal(await lines.count(), 4);
    await chip('Просрочено').click(); await says('Найдено: 1 из 3'); assert.equal(await lines.count(), 2);
    await fits('receivables'); await shot('receivables');
    await chip('Аванс').click(); await says('Найдено: 1 из 3'); assert.match(await lines.first().innerText(), /Образец Ритейл/);
    // Payables: a payee without a name is found too.
    await open('/finance/payables');
    await says('3 строки'); await chip('Срок не задан').click(); await says('Найдено: 1 из 3'); assert.match(await lines.first().innerText(), /Пример-Брокер/);
    await chip('Срок не задан').click(); await field('Найти получателя').fill('не указан'); await says('Найдено: 1 из 3');
    await fits('payables'); await shot('payables');
    assert.deepEqual(errors, [], `${width}px ${theme}`);
    await context.close();
  }
  console.log('Search of the six registers passed on desktop and phone, light and dark.');
} finally {
  await browser?.close();
  await new Promise(done => server ? server.close(done) : done());
  await rm(output, { recursive: true, force: true });
}
