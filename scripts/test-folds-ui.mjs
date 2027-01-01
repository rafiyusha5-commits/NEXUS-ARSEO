// Folding blocks (design step 2) in a browser: the batch card and the dashboard on real components. Defaults (main data
// open, secondary blocks folded with a summary; a dashboard tile with a deviation open, one in order folded), warnings
// that stay visible while folded, the choice remembered on this device and only where it differs from the default,
// "open / fold everything", the keyboard, and the key figures that stay at the top while the page scrolls on a computer.
// Synthetic data; external requests are blocked.
// Usage: node scripts/test-folds-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-folds-ui-'));
const shots = process.argv[3] ? resolve(process.argv[3]) : null;
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false, entry: join(root, 'tests/ui/folds.browser.tsx'), output: { path: output, filename: 'app.js' },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) }),
      new webpack.NormalModuleReplacementPlugin(/^(@\/app\/login\/actions|@\/lib\/auth\/access|\.\/notifications-badge)$/, join(root, 'tests/ui/sidebar-dependencies.tsx')),
      new webpack.NormalModuleReplacementPlugin(/^@\/app\/shipments\/actions$/, join(root, 'tests/ui/shipment-actions.mock.ts'))],
    resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { '@': join(root, 'src'), 'next/link$': join(root, 'tests/ui/next-link.mock.tsx') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: join(root, 'scripts/test-tsx-loader.mjs') }] },
  }, (error, stats) => error || stats.hasErrors() ? fail(error || Error(stats.toString({ all: false, errors: true }))) : done()));
  const js = await readFile(join(output, 'app.js'));
  const css = (await readFile(join(root, 'src/app/globals.css'), 'utf8')).replace(/@import[^;]+;/g, '');
  const assets = new Map();
  for (const [urlPath, file, contentType] of [
    ['/fonts/body.ttf', 'src/app/fonts/GolosText-Variable.ttf', 'font/ttf'], ['/fonts/display.ttf', 'src/app/fonts/Jost-Variable.ttf', 'font/ttf'],
    ['/brand/arseo-lion-red.png', 'public/brand/arseo-lion-red.png', 'image/png'], ['/brand/nexus.png', 'public/brand/nexus.png', 'image/png'],
  ]) assets.set(urlPath, { data: await readFile(join(root, file)), contentType });
  const fonts = '@font-face{font-family:FixtureBody;src:url(/fonts/body.ttf);font-weight:400 700}@font-face{font-family:FixtureDisplay;src:url(/fonts/display.ttf);font-weight:500 700}:root{--font-body:FixtureBody;--font-display:FixtureDisplay}';
  server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const requested = new URL(request.url, 'http://localhost');
    const asset = assets.get(requested.pathname === '/_next/image' ? requested.searchParams.get('url') : requested.pathname);
    if (asset) { response.setHeader('Content-Type', asset.contentType); response.end(asset.data); return; }
    if (requested.pathname === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(js); return; }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><html lang="ru" data-theme="light"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${fonts}${css}</style><div id="root"></div><script src="/app.js"></script></html>`);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  if (shots) await mkdir(shots, { recursive: true });
  const open = (page, id) => page.locator(`details[data-fold="${id}"]`).evaluate(node => node.open);
  const remembered = async context => (await context.cookies()).find(item => item.name === 'nexus-folds')?.value ?? '';
  const settle = page => page.waitForTimeout(50); // the toggle event is queued after the click

  // The batch card on a computer.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 800 }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    await page.goto(`${url}/?view=batch`); await page.locator('h1').waitFor();
    assert.deepEqual([await open(page, 'batch.main'), await open(page, 'batch.status'), await open(page, 'batch.regrades')], [true, false, false], 'main data open, the rest folded');
    const regrade = page.locator('details[data-fold="batch.regrades"]');
    assert.match(await regrade.locator('.fold-summary').innerText(), /^2 операции · последняя 28\.11 — 120 шт\. в партию до 31\.05\.2027 · отменено 1$/);
    assert.ok(await regrade.locator('.fold-alert .status').isVisible(), 'the warning of a folded block is visible');
    assert.ok(await page.locator('.fold-notice').isVisible(), 'the notice above the tabs never folds');
    assert.match(await page.locator('.fold-notice').innerText(), /есть и со сроком до 31\.05\.2027/);
    assert.equal(await page.locator('#expiry-regrade').isVisible(), false, 'folded content is hidden');
    if (shots) await page.screenshot({ path: join(shots, 'folds-batch-1440.png') });

    await regrade.locator(':scope > summary').click(); await settle(page);
    assert.equal(await open(page, 'batch.regrades'), true);
    assert.ok(await page.locator('#expiry-regrade').isVisible());
    assert.equal(await remembered(context), 'batch.regrades:1');
    await page.locator('details[data-fold="batch.main"] summary').click(); await settle(page);
    assert.equal(await remembered(context), 'batch.regrades:1|batch.main:0');
    const cookie = (await context.cookies()).find(item => item.name === 'nexus-folds');
    assert.equal(cookie.path, '/'); assert.equal(cookie.sameSite, 'Lax');
    assert.ok(cookie.expires * 1000 - Date.now() > 360 * 24 * 3600 * 1000, 'kept for a year');

    await page.reload(); await page.locator('h1').waitFor();
    assert.deepEqual([await open(page, 'batch.main'), await open(page, 'batch.status'), await open(page, 'batch.regrades')], [false, false, true], 'the page comes as it was left');
    await page.locator('details[data-fold="batch.main"] summary').click(); await settle(page);
    assert.equal(await remembered(context), 'batch.regrades:1', 'back to the default: nothing to remember');

    await page.getByRole('button', { name: 'Свернуть всё' }).click(); await settle(page);
    assert.deepEqual([await open(page, 'batch.main'), await open(page, 'batch.status'), await open(page, 'batch.regrades')], [false, false, false]);
    assert.equal(await remembered(context), 'batch.main:0');
    await page.getByRole('button', { name: 'Развернуть всё' }).click(); await settle(page);
    assert.deepEqual([await open(page, 'batch.main'), await open(page, 'batch.status'), await open(page, 'batch.regrades')], [true, true, true]);
    assert.deepEqual((await remembered(context)).split('|').sort(), ['batch.regrades:1', 'batch.status:1']);

    await page.locator('details[data-fold="batch.status"] summary').focus();
    await page.keyboard.press('Enter'); await settle(page);
    assert.equal(await open(page, 'batch.status'), false, 'a block folds from the keyboard');
    await page.keyboard.press('Space'); await settle(page);
    assert.equal(await open(page, 'batch.status'), true);

    // Scrolled to the end, the key figures are still at the top. globals.css scrolls smoothly, so the jump is instant
    // and the check waits until the page has reached its end instead of a fixed pause.
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    await page.waitForFunction(() => window.scrollY + innerHeight >= document.documentElement.scrollHeight - 1, null, { timeout: 5000 }).catch(() => {});
    const scrolled = await page.evaluate(() => ({ y: window.scrollY, height: document.documentElement.scrollHeight, view: innerHeight }));
    assert.ok(scrolled.y > 300, `the page scrolled (${JSON.stringify(scrolled)})`);
    const bar = await page.locator('.keybar').boundingBox();
    assert.ok(bar.y >= -1 && bar.y <= 2, `the key figures stay at the top (y=${bar.y})`);
    if (shots) await page.screenshot({ path: join(shots, 'folds-batch-1440-scrolled.png') });
    assert.deepEqual(errors, []);
    await context.close();
  }

  // The batch card on a phone: one column, no sticky bar, no horizontal scroll.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    await context.addCookies([{ name: 'nexus-folds', value: 'batch.regrades:1', url }]);
    const page = await context.newPage();
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    await page.goto(`${url}/?view=batch`); await page.locator('h1').waitFor();
    assert.equal(await open(page, 'batch.regrades'), true, 'the server side reads what this device remembers');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal scroll on a phone');
    assert.equal(await page.locator('.keybar').evaluate(node => getComputedStyle(node).position), 'static');
    const head = await page.locator('details[data-fold="batch.status"] summary').boundingBox();
    assert.ok(head.width <= 390, 'a block head fits the phone');
    assert.ok(await page.locator('details[data-fold="batch.status"] .fold-summary').isVisible(), 'the summary is under the title on a phone');
    if (shots) await page.screenshot({ path: join(shots, 'folds-batch-390.png'), fullPage: true });
    await context.close();
  }

  // The dashboard: a deviation opens the details, a tile in order keeps them folded.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    await page.goto(`${url}/?view=dashboard`); await page.locator('h1').waitFor();
    const state = name => page.locator('.executive-tile').filter({ has: page.locator(`#tile-${name}`) });
    assert.equal(await open(page, 'dash.cash.alert'), true);
    assert.equal(await open(page, 'dash.receivables.alert'), true);
    assert.equal(await open(page, 'dash.shelf_life.alert'), true);
    assert.equal(await open(page, 'dash.decisions.alert'), true);
    assert.equal(await open(page, 'dash.revenue.ok'), false, 'a tile in order keeps its details folded');
    assert.equal(await page.locator('.executive-tile-error details').count(), 0, 'a tile without data has no details');
    assert.match(await state('cash').locator('.executive-tile-state').innerText(), /разрыв/);
    assert.match(await state('shelf_life').locator('.executive-tile-state').innerText(), /есть просрочка/);
    assert.equal(await state('revenue').locator('.executive-tile-state .status').count(), 0, 'revenue is not in order or out of it');
    assert.equal(await page.locator('.executive-attention span').count(), 6, 'each point needing attention is its own mark');
    assert.ok(await state('revenue').locator('strong').first().isVisible(), 'the figure of a folded tile stays visible');
    if (shots) await page.screenshot({ path: join(shots, 'folds-dashboard-1440.png') });
    await page.getByRole('button', { name: 'Свернуть подробности' }).click(); await settle(page);
    assert.equal(await page.locator('.executive-more[open]').count(), 0);
    assert.ok((await remembered(context)).includes('dash.cash.alert:0'));
    assert.ok(!(await remembered(context)).includes('dash.revenue'), 'a choice equal to the default is not remembered');
    await page.reload(); await page.locator('h1').waitFor();
    assert.equal(await page.locator('.executive-more[open]').count(), 0, 'folded after a reload');
    await state('revenue').locator('.executive-more > summary').click(); await settle(page);
    assert.ok((await remembered(context)).includes('dash.revenue.ok:1'));
    assert.deepEqual(errors, []);
    await context.close();
  }
  // The dashboard arranged on this device (design step 3): hide, show and move tiles; a hidden tile's problem stays said.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    await page.goto(`${url}/?view=dashboard`); await page.locator('h1').waitFor();
    const order = () => page.locator('.executive-tile .executive-tile-head p[id^="tile-"]').evaluateAll(nodes => nodes.map(node => node.id.slice(5)));
    const arranged = async () => (await context.cookies()).find(item => item.name === 'nexus-dashboard')?.value;
    assert.deepEqual(await order(), ['revenue', 'receivables', 'customers', 'payables', 'cash', 'shelf_life', 'shipments', 'decisions']);
    assert.equal(await page.locator('#dashboard-settings').count(), 0, 'the settings open on request');
    await page.getByRole('button', { name: 'Настроить плитки' }).click();
    const settings = page.locator('#dashboard-settings');
    assert.equal(await page.getByRole('button', { name: 'Готово' }).getAttribute('aria-expanded'), 'true');
    assert.equal(await settings.getByRole('listitem').count(), 8);
    assert.ok(await settings.getByRole('button', { name: 'Выше: Выручка и маржа' }).isDisabled(), 'the first tile does not go up');

    await settings.getByRole('checkbox', { name: 'Прогноз денег' }).uncheck();
    assert.deepEqual(await order(), ['revenue', 'receivables', 'customers', 'payables', 'shelf_life', 'shipments', 'decisions'], 'a hidden tile is gone at once');
    assert.match(await page.locator('.executive-attention').innerText(), /Кассовый разрыв в EUR с 10\.12 · плитка скрыта/, 'its problem stays said');
    assert.match(await page.locator('.dashboard-hidden').innerText(), /Скрыто на этом устройстве: Прогноз денег\./);
    const up = settings.getByRole('button', { name: 'Выше: Требует решения' });
    await up.focus();
    for (let step = 0; step < 7; step++) await page.keyboard.press('Enter');
    assert.ok(await up.isDisabled(), 'moved to the top from the keyboard');
    assert.deepEqual(await order(), ['decisions', 'revenue', 'receivables', 'customers', 'payables', 'shelf_life', 'shipments']);
    assert.equal(await arranged(), 'decisions|revenue|receivables|customers|payables|-cash|shelf_life|shipments');
    if (shots) await page.screenshot({ path: join(shots, 'dashboard-arranged-1440.png') });

    await page.reload(); await page.locator('h1').waitFor();
    assert.deepEqual(await order(), ['decisions', 'revenue', 'receivables', 'customers', 'payables', 'shelf_life', 'shipments'], 'the page comes arranged');
    await page.locator('.dashboard-hidden').getByRole('button', { name: 'Показать' }).click();
    await page.locator('#dashboard-settings').getByRole('checkbox', { name: 'Прогноз денег' }).check();
    assert.ok((await order()).includes('cash'));
    await page.locator('#dashboard-settings').getByRole('button', { name: 'Как было' }).click();
    assert.deepEqual(await order(), ['revenue', 'receivables', 'customers', 'payables', 'cash', 'shelf_life', 'shipments', 'decisions']);
    assert.equal(await arranged(), undefined, 'the default leaves no cookie');
    await page.getByRole('button', { name: 'Готово' }).click();
    assert.equal(await page.locator('#dashboard-settings').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    // On a phone the settings fit the screen.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    await page.goto(`${url}/?view=dashboard`); await page.locator('h1').waitFor();
    await page.getByRole('button', { name: 'Настроить плитки' }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal scroll with the settings open');
    await context.close();
  }
  // The positions of a shipment under trucks and orders (owner 31.12.2026).
  const position = (page, text) => page.locator('.item-line').filter({ hasText: text });
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    await page.goto(`${url}/?view=positions`); await page.locator('h1').waitFor();
    const truck = 'shipment.items.truck-1', order = `${truck}.order-1`;
    assert.deepEqual([await open(page, truck), await open(page, 'shipment.items.truck-2'), await open(page, order), await open(page, `${truck}.order-2`)], [true, true, false, false], 'trucks open, orders folded');
    assert.deepEqual([await open(page, 'shipment.items.truck-2.order-none'), await open(page, 'shipment.items.truck-none'), await open(page, 'shipment.items.truck-none.order-3')], [true, true, true], 'goods without an order or a truck are open');
    const head = id => page.locator(`details[data-fold="${id}"] > summary`);
    const words = async id => (await head(id).innerText()).replace(/\s+/g, ' ').trim();
    assert.equal(await words(truck), 'Автомобиль №1 TEST 001 заказов: 6 · 7 поз. 77 042 шт 102 913,00 EUR', 'a truck says its totals');
    assert.equal(await words(order), 'AB-50 2 поз. 14 688 шт 22 752,00 EUR', 'a folded order says its totals');
    assert.equal(await words('shipment.items.truck-2.order-none'), 'Без заказа 1 поз. 100 шт 100,00 EUR');
    if (shots) await page.screenshot({ path: join(shots, 'folds-positions-1440.png'), fullPage: true });

    // An order folds on its own, a truck with everything in it; the totals stand in the columns of the goods.
    await head(order).click(); await settle(page);
    assert.ok(await position(page, 'TEST-1 ·').isVisible() && !await position(page, 'TEST-3 ·').isVisible(), 'only the goods of this order open');
    const right = async locator => { const box = await locator.boundingBox(); return Math.round(box.x + box.width); };
    for (const label of ['Кол-во', 'Сумма']) {
      const column = await right(position(page, 'TEST-1 ·').locator(`[data-label="${label}"]`));
      for (const id of [truck, order]) assert.ok(Math.abs(await right(head(id).locator(`[data-label="${label}"]`)) - column) <= 4, `${label}: the total of ${id} is in the column`);
    }
    await position(page, 'TEST-1 ·').locator('summary').click(); await settle(page);
    assert.ok(await position(page, 'TEST-1 ·').getByLabel('Количество').isVisible(), 'the fields of a line still open by the pencil');
    assert.ok(await open(page, order) && await open(page, truck), 'opening a line folds nothing');
    const colour = id => page.locator(`details[data-fold="${id}"] .item-order-code`).evaluate(node => getComputedStyle(node).backgroundColor);
    assert.equal(await colour(order), await colour('shipment.items.truck-2.order-1'), 'one order, one colour in both trucks');
    assert.equal(new Set(await Promise.all([1, 2, 3, 4, 5, 6].map(n => colour(`${truck}.order-${n}`)))).size, 6, 'six orders, six colours');
    await head(truck).click(); await settle(page);
    assert.ok(!await head(order).isVisible() && await head('shipment.items.truck-2.order-1').isVisible(), 'the truck folds whole, the other one stays');
    assert.match(await words(truck), /102 913,00 EUR$/, 'a folded truck keeps its total');
    assert.equal(await remembered(context), 'shipment.items.truck-1.order-1:1|shipment.items.truck-1:0', 'remembered by place, without order codes');
    await page.reload(); await page.locator('h1').waitFor();
    assert.deepEqual([await open(page, truck), await open(page, order)], [false, true], 'comes as it was left');

    // The buttons move only this list, the keyboard folds too.
    await page.getByRole('button', { name: 'Развернуть всё' }).click(); await settle(page);
    assert.equal(await page.locator('.shipment-item-list details[data-fold]:not([open])').count(), 0, 'everything is open');
    assert.equal(await open(page, 'shipment.invoice-goods'), false, 'another block of the page is not touched');
    assert.equal(await position(page, 'TEST-3 ·').evaluate(node => node.open), false, 'the fields of the lines stay folded');
    await page.locator('details[data-fold="shipment.invoice-goods"] > summary').click(); await settle(page);
    assert.ok(!(await remembered(context)).includes('invoice-goods'), 'nor remembered');
    if (shots) await page.screenshot({ path: join(shots, 'folds-positions-open-1440.png'), fullPage: true });
    await page.getByRole('button', { name: 'Свернуть всё' }).click(); await settle(page);
    assert.equal(await page.locator('.shipment-item-list details[data-fold][open]').count(), 0);
    await head(truck).focus(); await page.keyboard.press('Enter'); await settle(page);
    assert.equal(await open(page, truck), true, 'a truck opens from the keyboard');
    assert.deepEqual(errors, []);

    await page.goto(`${url}/?view=positions&prices=no&open=all`); await page.locator('h1').waitFor();
    assert.equal(await page.locator('.item-truck-head').first().getByText('EUR').count(), 0, 'without the right to purchase prices there are no sums');
    assert.ok(Math.abs(await right(head(order).locator('[data-label="Кол-во"]')) - await right(position(page, 'TEST-1 ·').locator('[data-label="Кол-во"]'))) <= 4);
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    const page = await context.newPage();
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    await page.goto(`${url}/?view=positions&open=all`); await page.locator('h1').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'the positions fit a phone');
    assert.ok((await page.locator('.item-truck-head').first().boundingBox()).height >= 44, 'a truck is easy to press');
    assert.ok((await page.locator('.item-order-head').first().boundingBox()).height >= 44, 'an order is easy to press');
    if (shots) await page.screenshot({ path: join(shots, 'folds-positions-390.png'), fullPage: true });
    await context.close();
  }
  // The trucks of a shipment on the tab «Доставка» (owner 01.01.2027): the bar folds the truck, ✎ and «⋯» stand over it.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    await page.goto(`${url}/?view=trucks`); await page.locator('h1').waitFor();
    const id = number => `shipment.delivery.truck-${number}`;
    const card = number => page.locator('.truck-card').filter({ has: page.locator(`details[data-fold="${id(number)}"]`) });
    const words = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
    const sent = () => page.evaluate(() => window.submitted.map(entries => Object.fromEntries(entries)));
    assert.deepEqual([await open(page, id(1)), await open(page, id(2)), await open(page, id(3)), await open(page, id(4))], [true, true, true, false], 'trucks open, a cancelled one folded');
    assert.equal(await words(card(1).locator('.truck-head')), 'Автомобиль №1 TEST 001 Разгружен · принят');
    const first = await words(card(1).locator('.truck-body'));
    for (const text of ['Кому платим ТОО «Проверочный экспедитор» Перевозчик ТОО «Проверочный перевозчик» Водитель', 'Водитель Проверкин-Тестовый Проверяй Тестович Телефон +7 700 000 00 01 Документ паспорт 000000001', 'Тягач TEST 001 · МАРКА-1', 'Товар 2 поз. · 120 500 шт',
      'Места 5 500 кор. · 43 паллеты паллеты по листу приёмки', 'Брутто 12 001 кг', 'С паллетами 13 076 кг паллета 25 кг', 'Погрузка 03.11.2026 Прибытие 14.11.2026 Приёмка 15.11.2026'])
      assert.ok(first.includes(text), `truck 1 says «${text}»: ${first}`);
    const second = await words(card(2).locator('.truck-body'));
    for (const text of ['Кому платим загрузите договор-заявку или впишите через ✎ Перевозчик', 'Водитель —', 'Температура +15…+20 °C Примечание Проверочное примечание', '≈ 20,5 паллеты паллеты по упаковке', 'С паллетами — нужно целое число паллет', 'Прибытие 25.11.2026 план Приёмка —'])
      assert.ok(second.includes(text), `truck 2 says «${text}»: ${second}`);
    assert.match(await words(card(3).locator('.truck-body')), /Груз не закреплён: распределите его на вкладке «Товары»/);
    assert.equal(await page.locator('.truck-card input:visible').count(), 0, 'no open fields before ✎');
    assert.equal(await card(1).locator('.truck-next').count(), 0, 'a received truck has nothing left to do');
    assert.ok(await card(2).getByRole('link', { name: 'Принять товар' }).isVisible() && await card(3).getByRole('link', { name: 'Принять товар' }).count() === 0);
    if (shots) await page.screenshot({ path: join(shots, 'folds-trucks-1440.png'), fullPage: true });

    // The bar folds the truck and then says what is inside; the choice is remembered by the number of the truck.
    await card(1).locator('.truck-head').click({ position: { x: 20, y: 20 } }); await settle(page);
    assert.deepEqual([await open(page, id(1)), await open(page, id(2))], [false, true]);
    assert.equal(await words(card(1).locator('.truck-head')), 'Автомобиль №1 TEST 001 Разгружен · принят платим: ТОО «Проверочный экспедитор» · 2 поз. · 43 паллеты');
    assert.equal(await remembered(context), `${id(1)}:0`);

    // ✎ of a folded truck opens it with the form in place of the values; «⋯» folds nothing.
    await card(1).getByRole('button', { name: 'Изменить: автомобиль №1' }).click(); await settle(page);
    assert.equal(await open(page, id(1)), true);
    await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'freight_payee'); // the first field is ready to type in
    assert.equal(await card(1).locator('.truck-groups').count(), 0, 'the form stands in place of the values');
    if (shots) await page.screenshot({ path: join(shots, 'folds-trucks-edit-1440.png'), fullPage: true });
    await card(1).getByLabel('Водитель', { exact: true }).fill('Новый Водитель');
    await page.evaluate(() => { window.refuse = 'Отказ базы'; });
    await card(1).getByRole('button', { name: 'Сохранить' }).click();
    await page.locator('#transports .login-error', { hasText: 'Отказ базы' }).waitFor();
    assert.equal(await card(1).getByLabel('Водитель', { exact: true }).inputValue(), 'Новый Водитель', 'after a refusal the form stays as it was filled in');
    await card(1).getByRole('button', { name: 'Сохранить' }).click();
    await card(1).locator('.truck-groups').waitFor();
    assert.match(await words(card(1).locator('.truck-body')), /Водитель Новый Водитель/, 'saved: the values are back');
    const update = (await sent()).at(-1);
    assert.deepEqual([update.action, update.transport_id, update.driver_phone, update.planned_loading_date, update.freight_payee], ['update', 't1', '+7 700 000 00 01', '2026-11-02', 'ТОО «Проверочный экспедитор»'], 'the whole form is sent');
    await card(1).getByRole('button', { name: 'Изменить: автомобиль №1' }).click();
    await card(1).getByRole('button', { name: 'Отмена' }).click();
    assert.equal(await card(1).locator('.truck-groups').count(), 1);
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Изменить: автомобиль №1'); // the keyboard is back at ✎

    // The weight of an empty pallet by its own ✎: the total is counted while typing.
    await card(1).getByRole('button', { name: 'Изменить вес пустой паллеты' }).click();
    assert.equal(await card(1).getByLabel('Вес пустой паллеты, кг').inputValue(), '25');
    assert.ok(await card(1).getByRole('button', { name: 'Сохранить' }).isDisabled(), 'nothing changed, nothing to save');
    await card(1).getByLabel('Вес пустой паллеты, кг').fill('22');
    assert.match(await words(card(1).locator('.truck-pallet-form')), /С паллетами будет 12 947 кг/);
    await card(1).getByRole('button', { name: 'Сохранить' }).click();
    await card(1).locator('.truck-pallet-form').waitFor({ state: 'detached' });
    assert.match(await words(card(1).locator('.truck-pallets')), /С паллетами 12 947 кг паллета 22 кг/);

    // «⋯»: a received truck cannot be deleted; another one is deleted from there.
    await card(1).getByRole('button', { name: 'Другие действия: автомобиль №1' }).click(); await settle(page);
    assert.match(await words(card(1).locator('.todo-pop')), /Автомобиль принят на склад, удалить его нельзя/);
    assert.equal(await open(page, id(1)), true, 'the menu folds nothing');
    await page.keyboard.press('Escape');
    await card(3).getByRole('button', { name: 'Другие действия: автомобиль №3' }).click();
    await card(3).getByRole('button', { name: 'Удалить автомобиль №3' }).click();
    await page.waitForFunction(() => window.submitted.at(-1)[0][1] === 'remove');
    assert.equal((await sent()).at(-1).transport_id, 't3');
    await page.keyboard.press('Escape');
    await card(3).getByLabel('Статус: автомобиль №3').selectOption('loading');
    await card(3).locator('.truck-next').getByRole('button', { name: 'Сохранить' }).click();
    await card(3).locator('.truck-head .status', { hasText: 'На загрузке' }).waitFor();
    assert.equal(await card(4).getByRole('button', { name: /Изменить/ }).count(), 0, 'a cancelled truck is not edited');
    await page.getByRole('button', { name: 'Свернуть всё' }).click(); await settle(page);
    assert.equal(await page.locator('#transports details[data-fold][open]').count(), 0);
    await card(2).locator('.truck-head').focus(); await page.keyboard.press('Enter'); await settle(page);
    assert.equal(await open(page, id(2)), true, 'a truck opens from the keyboard');
    assert.deepEqual(errors, []);

    await page.goto(`${url}/?view=trucks&edit=no&open=all`); await page.locator('h1').waitFor();
    assert.equal(await page.locator('.truck-tools button, .truck-card select, .transport-add, .truck-pallets button').count(), 0, 'without the right to change there is nothing to press');
    assert.match(await words(card(2).locator('.truck-body')), /Кому платим — Перевозчик/, 'and no advice to change');

    // Until the database has the field (202701010100) the card works without it, and the form does not send it.
    await page.goto(`${url}/?view=trucks&payee=no&open=all`); await page.locator('h1').waitFor();
    assert.equal(await page.getByText('Кому платим').count(), 0);
    await card(2).getByRole('button', { name: 'Изменить: автомобиль №2' }).click();
    assert.equal(await page.locator('[name="freight_payee"]').count(), 0);
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    const page = await context.newPage();
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    await page.goto(`${url}/?view=trucks`); await page.locator('h1').waitFor();
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    assert.ok(await fits(), 'the trucks fit a phone');
    if (shots) await page.screenshot({ path: join(shots, 'folds-trucks-390.png'), fullPage: true });
    const first = page.locator('.truck-card').first();
    for (const name of ['Изменить: автомобиль №1', 'Другие действия: автомобиль №1']) {
      const box = await first.getByRole('button', { name }).boundingBox();
      assert.ok(box && box.width >= 44 && box.height >= 44, `${name} is easy to press`);
    }
    await first.getByRole('button', { name: 'Другие действия: автомобиль №1' }).click();
    const menu = await first.locator('.todo-pop').boundingBox();
    assert.ok(menu.x >= 0 && menu.x + menu.width <= 390 && menu.width > 200, 'the menu is on the screen');
    await page.keyboard.press('Escape');
    await first.getByRole('button', { name: 'Изменить: автомобиль №1' }).click();
    assert.ok(await first.getByRole('button', { name: 'Отмена' }).isVisible() && await fits(), 'the form fits a phone with both buttons');
    await context.close();
  }
  console.log('PASS folds UI: defaults, warnings visible while folded, remembered per device, all at once, keyboard, sticky key figures, phone; dashboard arranged per device; positions under trucks and orders; trucks of the delivery tab');
} finally {
  await browser?.close();
  server?.close();
  await rm(output, { recursive: true, force: true });
}
