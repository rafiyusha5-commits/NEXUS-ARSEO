// «Расходы и себестоимость» by shipment (owner decision of 23.12.2026): folded shipments with what is left to do, finished
// ones together, a search and filters by the next step, one button per expense, the card of an expense beside its
// document, the landed cost of a shipment, view rights. Real components, synthetic shipments and sums, Chromium.
// Usage: node scripts/test-expense-list-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-expense-list-ui-'));
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/expense-list.browser.tsx'), output: { path: output, filename: 'app.js' },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) })],
    resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { '@': join(root, 'src'), 'next/link$': join(root, 'tests/ui/next-link.mock.tsx') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: join(root, 'scripts/test-tsx-loader.mjs') }] },
  }, (error, stats) => error || stats.hasErrors() ? fail(error || Error(stats.toString({ all: false, errors: true }))) : done()));
  const js = await readFile(join(output, 'app.js'));
  const css = (await readFile(join(root, 'src/app/globals.css'), 'utf8')).replace(/@import[^;]+;/g, '');
  const font = await readFile(join(root, 'src/app/fonts/GolosText-Variable.ttf'));
  const fonts = '@font-face{font-family:FixtureBody;src:url(/font.ttf);font-weight:400 700}:root{--font-body:FixtureBody;--font-display:FixtureBody}*{box-sizing:border-box}body{font-family:FixtureBody,sans-serif;margin:0}.app-shell{display:block!important}';
  const sheet = '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="560"><rect width="420" height="560" fill="#fff"/><text x="30" y="60" font-size="22">Счёт № 15 (пример)</text><text x="30" y="110" font-size="18">Итого: 450 000</text></svg>';
  server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const theme = /theme=dark/.test(request.headers.cookie ?? '') ? 'dark' : 'light';
    if (request.url === '/font.ttf') { response.setHeader('Content-Type', 'font/ttf'); response.end(font); }
    else if (request.url.includes('/view?')) { response.setHeader('Content-Type', 'image/svg+xml'); response.end(sheet); }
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
    const shot = async name => { if (process.argv[3]) { await mkdir(resolve(process.argv[3]), { recursive: true }); await page.screenshot({ path: join(resolve(process.argv[3]), `expense-list-${name}-${width}-${theme}.png`) }); } };
    const fits = async what => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px: ${what} fits the screen`);
    const phone = width < 700, rows = page.locator('.cost-row'), groups = page.locator('.cost-group'), search = page.getByRole('searchbox', { name: 'Найти расход' }), drawer = page.locator('.doc-drawer');
    const address = () => { const at = new URL(page.url()); return at.pathname + at.search; };
    const id = n => `ac500000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
    const sent = async () => { await page.waitForFunction(() => document.getElementById('sent').textContent); return JSON.parse(await page.locator('#sent').textContent()); };
    const plain = async locator => (await locator.innerText()).replace(/\s+/g, ' ');

    // Shipments are folded; the finished one is behind «Готово».
    await page.goto(`${url}/finance`);
    await groups.first().waitFor();
    assert.equal(await groups.count(), 3); assert.equal(await rows.count(), 0);
    assert.match(await plain(groups.nth(0)), /SH-2026-0111 3 расхода на 570 000 ₸ \+ 18 250,50 € осталось 2 дела/);
    assert.match(await plain(groups.nth(1)), /SH-2026-0112 1 расход на 380 000 ₸ утвердить себестоимость/);
    assert.match(await plain(page.locator('.journal-found')), /3 расхода ждут действия/);
    await shot('folded'); await fits('folded shipments');
    const finished = page.getByRole('button', { name: /Готово: 1 поставка/ });
    await finished.click(); assert.equal(await groups.count(), 4); assert.match(await plain(groups.nth(3)), /SH-2026-0113 .*всё оплачено/); await finished.click(); assert.equal(await groups.count(), 3);

    // One button per expense, the next step; the plan and the cancelled are named, not counted.
    await page.getByRole('button', { name: /SH-2026-0111/ }).click();
    assert.equal(await rows.count(), 5); assert.equal(await rows.locator('.todo-action').count(), 2);
    assert.match(await plain(rows.nth(0)), /Перевозка .*Распределить$/); assert.match(await plain(rows.nth(1)), /Брокер .*Отметить оплату$/); assert.match(await plain(rows.nth(2)), /18 250,50 € ✓ Оплачен$/);
    assert.match(await plain(rows.nth(3)), /получатель не указан .*План$/); assert.match(await plain(rows.nth(4)), /Отменён$/);
    assert.match(await plain(page.locator('.cost-foot')), /Себестоимость: сначала распределите ещё 1 расход$/);
    await shot('open'); await fits('open shipment');
    await rows.nth(1).getByRole('button', { name: 'Отметить оплату' }).click(); assert.deepEqual(await sent(), ['pay', { p_expense_id: id(2) }]);
    assert.equal(address(), '/finance', 'a button of a line does not open the card');

    // Search and the next step over every shipment.
    await search.fill('410 000'); assert.equal(await rows.count(), 1); assert.match(await plain(groups.first()), /SH-2026-0113/, 'a finished shipment is found too');
    await search.fill('шоколад'); assert.equal(await rows.count(), 0); assert.match(await plain(page.locator('.journal-found')), /ничего не найдено/);
    await page.getByRole('button', { name: 'Показать все расходы' }).click();
    const chip = page.getByRole('button', { name: 'Оплачено: 3' });
    await chip.click(); assert.equal(await rows.count(), 3); assert.equal(await page.locator('.cost-foot').count(), 0); await shot('filter'); await fits('filter'); await chip.click();
    assert.equal(await rows.count(), 5, 'what was open stays open');

    // The card: the document beside the data, how to spread, the rare things folded.
    await rows.nth(0).locator('.cost-sum').click(); await drawer.waitFor();
    assert.equal(address(), `/finance?expense=${id(1)}`); assert.equal(await rows.count(), 5);
    await drawer.locator('.doc-sheet img').waitFor();
    assert.match(await plain(drawer), /Перевозка, 450 000 ₸ .*Поставка SH-2026-0111 .*Состояние Подтверждён .*Актобе — Алматы/);
    await shot('card'); await fits('card');
    await drawer.getByLabel('Разделить между товарами').selectOption('by_weight'); await drawer.getByRole('button', { name: 'Распределить', exact: true }).click();
    assert.deepEqual(await sent(), ['allocate', { p_expense_id: id(1), at_expense: id(1), method: 'by_weight', target_currency_id: id(90) }]);
    await drawer.getByText('Отменить расход').first().click(); await drawer.getByLabel('Причина отмены').fill('внесён дважды'); await fits('cancelling');
    await drawer.getByRole('button', { name: 'Отменить расход' }).click(); await page.waitForFunction(() => /cancel/.test(document.getElementById('sent').textContent));
    assert.deepEqual((await sent())[1].reason, 'внесён дважды');
    await drawer.getByRole('link', { name: /Закрыть/ }).click(); assert.equal(address(), '/finance');
    await page.goto(`${url}/finance?expense=${id(2)}`); assert.match(await plain(drawer), /нет доступа к нему.*Отметить оплату/);
    await page.goto(`${url}/finance?expense=${id(5)}`); assert.match(await plain(drawer), /Причина отмены внесён дважды/); assert.equal(await drawer.locator('form').count(), 0);

    // The landed cost of a shipment; the list keeps to one shipment, and the answers come back to it.
    await page.goto(`${url}/finance?shipment=${id(52)}`); assert.equal(await groups.count(), 1); assert.equal(await rows.count(), 1);
    await page.getByRole('link', { name: 'Проверить и утвердить' }).click(); await drawer.waitFor(); assert.equal(address(), `/finance?shipment=${id(52)}&cost=${id(52)}`);
    assert.match(await plain(drawer), /Версия 1: 9 380 000 ₸ .*факт ниже плана на 20 000 ₸.*1001 · 9 800 ед\..* 10 000 ед\. по отгрузке поставщика.*курс 560,5 на дату таможенной декларации/);
    await shot('cost'); await fits('landed cost');
    await drawer.getByRole('button', { name: 'Утвердить себестоимость' }).click(); assert.deepEqual(await sent(), ['approve', { p_calculation_id: id(61), at_cost: id(52), at_shipment: id(52) }]);
    await page.keyboard.press('Escape'); await page.waitForURL(new RegExp(`shipment=${id(52)}$`));

    // Without rights: the same list without buttons and without the landed cost.
    await page.goto(`${url}/finance?rights=view&expense=${id(1)}`); await drawer.waitFor();
    assert.equal(await page.locator('.cost-row .todo-action, .cost-foot, .doc-drawer form').count(), 0); assert.match(await plain(drawer), /Следующий шаг делает сотрудник с правом рассчитывать себестоимость/);
    if (phone) await shot('view');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Expense list: shipments, search, steps, card, landed cost and view rights passed on desktop and phone, light and dark.');
} finally { await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true }); }
