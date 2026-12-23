// «Прайс» by brands (owner decision of 23.12.2026): folded brands with a search over everything, the common date once, an
// empty type of price without a column, the card of a product on the right by its address, ✎ per price, view rights.
// Real components, synthetic products and prices, Chromium.
// Usage: node scripts/test-price-list-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-price-list-ui-'));
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/price-list.browser.tsx'), output: { path: output, filename: 'app.js' },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) })],
    resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { '@': join(root, 'src'), 'next/link$': join(root, 'tests/ui/next-link.mock.tsx') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: join(root, 'scripts/test-tsx-loader.mjs') }] },
  }, (error, stats) => error || stats.hasErrors() ? fail(error || Error(stats.toString({ all: false, errors: true }))) : done()));
  const js = await readFile(join(output, 'app.js'));
  const css = (await readFile(join(root, 'src/app/globals.css'), 'utf8')).replace(/@import[^;]+;/g, '');
  const font = await readFile(join(root, 'src/app/fonts/GolosText-Variable.ttf'));
  const fonts = '@font-face{font-family:FixtureBody;src:url(/font.ttf);font-weight:400 700}:root{--font-body:FixtureBody;--font-display:FixtureBody}*{box-sizing:border-box}body{font-family:FixtureBody,sans-serif;margin:0}.app-shell{display:block!important}';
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
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    const shot = async name => { if (process.argv[3]) { await mkdir(resolve(process.argv[3]), { recursive: true }); await page.screenshot({ path: join(resolve(process.argv[3]), `price-list-${name}-${width}-${theme}.png`) }); } };
    const fits = async what => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px: ${what} fits the screen`);
    const phone = width < 700, rows = page.locator('.price-table tbody tr'), brands = page.locator('.price-brand'), search = page.getByRole('searchbox', { name: 'Найти товар' }), drawer = page.locator('.doc-drawer');
    const address = () => { const at = new URL(page.url()); return at.pathname + at.search; };

    // The list opens as brands; the common date is written once.
    await page.goto(`${url}/sales/prices`);
    await brands.first().waitFor();
    assert.equal(await brands.count(), 3); assert.equal(await rows.count(), 0, 'brands are folded');
    assert.match(await page.locator('.journal-found').innerText(), /6 товаров, цены за штуку с 20\.11\.2026/);
    assert.match(await brands.nth(2).innerText(), /Дельта[\s\S]*бренд не в справочнике/);
    await shot('brands'); await fits('folded brands');
    const alpha = page.getByRole('button', { name: /Альфа/ });
    await alpha.click(); assert.equal(await alpha.getAttribute('aria-expanded'), 'true'); assert.equal(await rows.count(), 3);
    await page.getByRole('button', { name: 'Раскрыть все' }).click(); assert.equal(await rows.count(), 6);

    // An empty type of price has no column; a phone shows one price, the rest are in the card.
    const heads = page.locator('.price-table').first().locator('thead th');
    assert.equal(await heads.count(), 6); assert.equal(await page.getByRole('columnheader', { name: /Консигнация/ }).count(), 0);
    assert.equal((await heads.filter({ visible: true }).count()), phone ? 2 : 6);
    if (!phone) {
      const cheap = await rows.first().innerText(); assert.doesNotMatch(cheap, /20\.11\.2026/); assert.match(cheap, /620(?!,)/, 'no empty kopecks'); assert.match(cheap, /1,11/);
      const manual = rows.filter({ hasText: 'Вафли ореховые' }); assert.match(await manual.innerText(), /✎[\s\S]*837[\s\S]*с 05\.12\.2026/, 'a manual price and its own date are marked');
    }
    await shot('open'); await fits('open brands');
    await page.getByRole('button', { name: 'Свернуть все' }).click(); assert.equal(await rows.count(), 0);

    // Search: by article, by words in any order, by brand; every brand found is open.
    await search.fill('1007'); assert.equal(await rows.count(), 1);
    await search.fill('200 вафли'); assert.equal(await rows.count(), 2); assert.match(await page.locator('.journal-found').innerText(), /Найдено: 2 товара/); await shot('search');
    await search.fill('мармелад'); assert.equal(await rows.count(), 0); assert.match(await page.locator('.journal-found').innerText(), /ничего не найдено/);
    await search.fill('карамель'); assert.match(await rows.first().innerText(), /Поставить цену/, 'a product without prices is found too');
    await page.getByRole('button', { name: 'Показать весь прайс' }).click(); assert.equal(await search.inputValue(), '');
    const chip = page.getByRole('button', { name: 'Без цены: 1' });
    await chip.click(); assert.equal(await rows.count(), 1); await fits('products without prices'); await chip.click();

    // The menu holds what an administrator needs once in a while.
    const more = page.getByRole('button', { name: 'Другие действия с прайсом' });
    await more.click(); await page.getByLabel('Цены на другую дату').waitFor(); await shot('menu'); await fits('menu');
    await page.keyboard.press('Escape'); assert.equal(await more.getAttribute('aria-expanded'), 'false');

    // A press anywhere on the line opens the card; the brand of the product stays open under it.
    await search.fill('1008'); await rows.first().locator('td').first().click();
    await drawer.waitFor(); assert.equal(address(), '/sales/prices?product=ab400000-0000-4000-8000-000000000004');
    assert.match(await drawer.innerText(), /Вафли ореховые 200 г[\s\S]*Артикул 1008 · Бета/); assert.equal(await rows.count(), 2);
    assert.equal(await drawer.locator('.price-line').count(), 6, 'every type of price, the empty one too');
    assert.match(await drawer.locator('.price-line').nth(2).innerText(), /Консигнация[\s\S]*нет цены/);
    assert.match(await drawer.getByRole('region', { name: 'История цен' }).innerText(), /Реализация: 837,00 ₸[\s\S]*согласовано с сетью[\s\S]*калькулятор, строка 14/);
    await shot('card'); await fits('card');

    // One ✎ at a time, the price is changed in its own line.
    const pens = drawer.locator('.price-line > summary'), forms = drawer.locator('.price-line[open]');
    await pens.first().click(); await pens.nth(2).click(); assert.equal(await forms.count(), 1);
    const form = forms.first();
    assert.equal(await form.getByLabel('Действует с').inputValue(), '2026-12-23');
    await form.getByLabel(/Новая цена/).fill('1 200,50'); await form.getByLabel('Почему меняем').fill('первая поставка'); await shot('edit'); await fits('edit');
    await form.getByRole('button', { name: 'Сохранить цену' }).click();
    await page.waitForFunction(() => document.getElementById('sent').textContent);
    assert.deepEqual(JSON.parse(await page.locator('#sent').textContent()), { product_id: 'ab400000-0000-4000-8000-000000000004', price_type_id: 't-cons', price: '1 200,50', valid_from: '2026-12-23', reason: 'первая поставка' });
    await drawer.getByRole('link', { name: /Закрыть/ }).click(); assert.equal(address(), '/sales/prices');

    // Without the right to manage: the same prices, nothing to press, no products without prices.
    await page.goto(`${url}/sales/prices?rights=view&product=ab400000-0000-4000-8000-000000000000&date=2026-12-01`);
    await drawer.waitFor(); assert.equal(await drawer.locator('.review-pen, form').count(), 0); assert.equal(await drawer.locator('.price-line').count(), 6);
    assert.equal(await page.locator('.list-chip').count(), 0);
    await page.keyboard.press('Escape'); await page.waitForURL(/\/sales\/prices\?date=2026-12-01$/);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Price list: brands, search, menu, card and a new price in place passed on desktop and phone, light and dark.');
} finally { await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true }); }
