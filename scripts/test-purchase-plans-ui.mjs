// «План закупок» (owner decision of 23.12.2026, docs/purchase-plans.md): plans by supplier, one next step each, the card of
// a plan with what there is, what is needed and what is ordered. The real page over synthetic plans. Chromium, computer
// and phone, light and dark.
// Usage: node scripts/test-purchase-plans-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-purchase-plans-ui-'));
const mock = name => join(root, 'tests/ui', name);
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/purchase-plans.browser.tsx'), output: { path: output, filename: 'app.js' },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) })],
    resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { 'server-only$': mock('nothing.mock.tsx'), 'next/link$': mock('next-link.mock.tsx'), 'next/navigation$': mock('next-navigation-address.mock.ts'),
      '@/lib/auth/access$': mock('access-data.mock.ts'), '@/components/app-sidebar$': mock('nothing.mock.tsx'), '@/app/purchase-plans/actions$': mock('plan-actions.mock.ts'), '@': join(root, 'src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: join(root, 'scripts/test-tsx-loader.mjs') }] },
  }, (error, stats) => error || stats.hasErrors() ? fail(error || Error(stats.toString({ all: false, errors: true }))) : done()));
  const js = await readFile(join(output, 'app.js'));
  const css = (await readFile(join(root, 'src/app/globals.css'), 'utf8')).replace(/@import[^;]+;/g, '');
  const font = await readFile(join(root, 'src/app/fonts/GolosText-Variable.ttf'));
  const fonts = '@font-face{font-family:FixtureBody;src:url(/font.ttf);font-weight:400 700}:root{--font-body:FixtureBody;--font-display:FixtureBody}*{box-sizing:border-box}body{font-family:FixtureBody,sans-serif;margin:0}.app-shell{display:block!important}a{color:inherit;text-decoration:inherit}#sent{display:none}';
  server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const theme = /theme=dark/.test(request.headers.cookie ?? '') ? 'dark' : 'light';
    if (request.url === '/font.ttf') { response.setHeader('Content-Type', 'font/ttf'); response.end(font); }
    else if (request.url === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(js); }
    else { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(`<!doctype html><html lang="ru" data-theme="${theme}"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${fonts}${css}</style><body><div id="root"></div><script src="/app.js"></script></body></html>`); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  const uuid = (group, n) => `${group}000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  browser = await chromium.launch({ headless: true });
  for (const [width, height, theme] of [[1280, 900, 'light'], [1280, 900, 'dark'], [390, 844, 'light'], [360, 740, 'dark']]) {
    const phone = width < 700;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    await context.addCookies([{ name: 'theme', value: theme, url }]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    const shot = async name => { if (process.argv[3]) { await mkdir(resolve(process.argv[3]), { recursive: true }); await page.screenshot({ path: join(resolve(process.argv[3]), `plans-${name}-${width}-${theme}.png`) }); } };
    const fits = async what => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px: ${what} fits the screen`);
    const groups = page.locator('.cost-group'), rows = page.locator('.plan-row'), drawer = page.locator('.doc-drawer'), chip = name => page.locator('.list-chip').filter({ hasText: name });
    const plain = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
    const row = name => rows.filter({ hasText: name }), line = sku => drawer.locator('.price-line').filter({ hasText: sku }), at = key => new URL(page.url()).searchParams.get(key);
    const press = name => drawer.getByRole('button', { name, exact: true }).click();
    const sent = async () => { await page.waitForFunction(() => document.getElementById('sent')?.textContent); const value = JSON.parse(await page.locator('#sent').textContent()); await page.evaluate(() => { document.getElementById('sent').textContent = ''; }); return value; };
    const open = async (query = '') => { await page.goto(`${url}/purchase-plans${query}`); await page.getByRole('heading', { name: 'План закупок', exact: true }).waitFor(); };
    const now = async text => { await drawer.locator('[aria-current=step]').filter({ hasText: text }).waitFor(); };

    // Suppliers with work first and open, past plans and suppliers without work folded; one button per plan.
    await open();
    assert.equal(await groups.count(), 3); assert.equal(await rows.count(), 4);
    assert.match(await plain(page.locator('.journal-found')), /4 плана ждут решения/);
    assert.match(await plain(row('заказ на январь')), /заказ на январь 4 товара 20\.12\.2026 8 100 шт\. Проверить и отправить/);
    assert.match(await plain(row('дозаказ шоколада')), /Создать поставку/); assert.match(await plain(row('Карамель')), /Проверить и утвердить/); assert.match(await plain(row('Вафли и мармелад')), /прогноз «Продажи, первый квартал», версия 2/);
    await fits('the list'); await shot('list');
    await groups.first().getByRole('button', { name: 'Показать' }).click(); assert.equal(await rows.count(), 6); assert.match(await plain(row('заказ на декабрь').first()), /✓ Поставка создана/);
    await page.getByRole('button', { name: /Без планов в работе: 1 поставщик/ }).click(); assert.equal(await groups.count(), 4);
    await groups.nth(3).getByRole('button', { name: /Muster/ }).click(); await row('пробная партия').waitFor();

    // A plan is found by a product in it; a filter keeps one step.
    const search = page.getByRole('searchbox', { name: 'Найти план' });
    await search.fill('шоколад'); await page.waitForFunction(() => document.querySelectorAll('.plan-row').length === 2);
    await search.fill('нет такого'); await page.getByText('По запросу «нет такого» ничего не найдено').waitFor();
    await page.getByRole('button', { name: 'Показать все планы' }).click();
    await chip('Ждут директора: 1').click(); assert.equal(await rows.count(), 1); await chip('Ждут директора: 1').click();

    // The card: what there is, what is needed, what is ordered; a difference and a product without a calculation are seen.
    await row('заказ на январь').getByRole('link', { name: 'Проверить и отправить' }).click();
    await now('Черновик');
    assert.match(await plain(drawer.locator('.plan-total')), /4 товара, 8 100 шт\. У 2 товаров количество отличается от рекомендации/);
    assert.match(await plain(line('1001')), /3 160 шт\. на складах 1 200, в пути 2 000, в резерве 300, не успеет продаться 40 .*6 900 шт\. в т\. ч\. страховой запас 500 не хватает 3 740 .*3 900 шт\. 65 коробов по 60 шт\. на 2 короба больше рекомендации/);
    assert.match(await plain(line('1002')), /хватает/); assert.match(await plain(line('1004')), /не указано .*нет в расчёте заказа/);
    await fits('the card'); await shot('card');
    await drawer.evaluate(node => node.scrollTo(0, node.scrollHeight)); await shot('card-end');
    if (phone) await drawer.evaluate(node => node.scrollTo(0, 0));

    // ✎ opens the quantity in packs; the stock under the fold goes with it.
    await line('1001').locator('summary').first().click();
    const count = line('1001').getByRole('spinbutton', { name: /^Заказываем, коробов/ });
    assert.equal(await count.inputValue(), '65'); await count.fill('63'); await line('1001').getByText('= 3 780 шт.').waitFor();
    await fits('an open line'); await shot('edit');
    await line('1001').getByLabel('Комментарий').fill('отказ'); await line('1001').getByRole('button', { name: 'Сохранить', exact: true }).click();
    assert.equal((await sent())[1].p_approved_quantity, '3780'); await drawer.getByText('База не приняла изменение').waitFor(); assert.equal(at('plan'), uuid('a1', 1));
    await count.fill('63'); await line('1001').getByLabel('Комментарий').fill('как рассчитано'); await line('1001').getByRole('button', { name: 'Сохранить', exact: true }).click();
    assert.deepEqual(await sent(), ['save', { p_plan_id: uuid('a1', 1), p_approved_quantity: '3780', p_product_id: uuid('e1', 1), p_planned_order_date: '', p_comment: 'как рассчитано', p_rounding_uom: 'box', p_pack_multiple: '60',
      p_stock_on_hand: '1200', p_stock_in_transit: '2000', p_stock_reserved: '300', p_safety_stock: '500', p_expiring_before_sale: '40', p_suggested_quantity: '3780' }]);
    await drawer.getByText('У 1 товара количество отличается от рекомендации').waitFor();
    assert.equal(await line('1001').evaluate(node => node.open), false, 'a saved line is closed');

    // A product is added in its own packs; the products already there are not offered.
    await drawer.getByText('Добавить товар', { exact: true }).click();
    const add = drawer.locator('.plan-add');
    assert.deepEqual(await add.locator('select[name=p_product_id]').locator('option').allTextContents(), ['Выберите товар поставщика', '1005 · Карамель мятная 150 г', '1006 · Пряники имбирные 300 г']);
    await add.locator('select[name=p_product_id]').selectOption(uuid('e1', 6)); await add.getByLabel('Заказываем чем').selectOption('pallet');
    await add.getByRole('spinbutton', { name: /^Заказываем, паллет/ }).fill('2'); await add.getByText('= 9 600 шт.').waitFor();
    await fits('a new product'); await shot('add');
    await add.getByRole('button', { name: 'Добавить в план' }).click();
    { const [name, data] = await sent(); assert.deepEqual([name, data.p_approved_quantity, data.p_pack_multiple, data.p_rounding_uom, data.p_suggested_quantity], ['save', '9600', '4800', 'pallet', '9600']); }
    await line('1006').waitFor(); assert.match(await plain(line('1006')), /2 паллеты по 4 800 шт\./);
    await line('1006').locator('summary').first().click(); await line('1006').getByRole('button', { name: 'Убрать из плана' }).click(); assert.equal((await sent())[0], 'remove');
    await page.waitForFunction(() => document.querySelectorAll('.plan-lines .price-line').length === 4);

    // The way of a plan: the logistics return it with a reason or pass it, the director approves, the shipment is created.
    await press('На логистическую проверку'); assert.equal((await sent())[0], 'submit'); await now('Проверка логистики');
    assert.equal(await drawer.locator('.review-pen').count(), 0, 'a plan being checked is not edited');
    // A refused return keeps the reason: React resets a form when its action ends.
    await drawer.getByText('Вернуть в черновик, чтобы изменить').click(); await drawer.getByLabel('Что исправить').fill('отказ'); await press('Вернуть в черновик'); await sent();
    await drawer.getByText('База не приняла изменение').waitFor(); await page.waitForTimeout(150);
    assert.equal(await drawer.getByLabel('Что исправить').inputValue(), 'отказ'); await drawer.getByLabel('Что исправить').fill('Меньше шоколада');
    await fits('a return'); await shot('review');
    await press('Вернуть в черновик'); assert.deepEqual(await sent(), ['review', { p_plan_id: uuid('a1', 1), decision: 'return', comment: 'Меньше шоколада' }]);
    await now('Черновик'); await drawer.getByText('Вернули в черновик: Меньше шоколада').waitFor();
    await press('На логистическую проверку'); await sent(); await now('Проверка логистики');
    await press('Логистика проверила'); assert.deepEqual(await sent(), ['review', { p_plan_id: uuid('a1', 1), decision: 'approve', comment: '' }]);
    await now('Утверждение директора'); await shot('approve'); await press('Утвердить план'); assert.equal((await sent())[0], 'approve');
    await now('Поставка');
    await drawer.getByLabel('Маршрут').selectOption({ index: 1 }); await drawer.getByLabel('Склад назначения').selectOption({ index: 1 }); await drawer.getByLabel('Валюта').selectOption({ index: 1 });
    await fits('a shipment of the plan'); await shot('order');
    await press('Создать поставку'); { const [name, data] = await sent(); assert.deepEqual([name, data.p_route_id, data.p_responsible_user_id], ['order', uuid('71', 1), 'u']); }
    await drawer.getByRole('link', { name: 'Закрыть' }).click(); await page.waitForFunction(() => !document.querySelector('.doc-drawer')); assert.equal(at('plan'), null);

    // A plan with its shipment, a replaced one, an unknown one.
    await open(`?plan=${uuid('a1', 5)}`); assert.equal(await drawer.getByRole('link', { name: 'Открыть поставку' }).getAttribute('href'), `/shipments/${uuid('f1', 1)}`);
    await open(`?plan=${uuid('a1', 6)}`); await drawer.getByText('Заменён новой версией').waitFor();
    await open(`?plan=${uuid('a1', 99)}`); await page.getByText('План не найден или у вас нет доступа к нему.').waitFor();

    // «+ План»: the calculation first, an approved forecast second.
    await open(); await page.getByRole('link', { name: '+ План' }).click();
    assert.equal(await drawer.getByRole('link', { name: 'Открыть «Заказ поставщику»' }).getAttribute('href'), '/replenishment/order');
    await drawer.getByLabel('Прогноз').selectOption({ index: 1 }); await fits('a new plan'); await shot('new');

    // Whose turn it is: the logistics see no approval, an employee who looks sees no buttons, the register alone has no goods.
    await open('?as=logistics'); assert.match(await plain(row('Карамель')), /Ждёт утверждения директора/);
    await open(`?as=logistics&plan=${uuid('a1', 3)}`); await drawer.getByText('Ждёт утверждения директора. Утверждает директор.').waitFor(); assert.equal(await drawer.getByRole('button', { name: 'Утвердить план' }).count(), 0);
    await open('?as=viewer'); assert.equal(await page.locator('.plan-row .todo-action').count(), 0); assert.equal(await page.getByRole('link', { name: '+ План' }).count(), 0);
    await open(`?as=viewer&plan=${uuid('a1', 3)}`); assert.equal(await drawer.locator('button,form,.review-pen').count(), 0);
    await open(`?as=register&plan=${uuid('a1', 1)}`); await drawer.getByText('видят сотрудники с правом').waitFor(); assert.equal(await drawer.locator('.plan-lines').count(), 0);
    await open('?nothing'); await page.getByText('Планов закупок пока нет. Создайте первый кнопкой «+ План».').waitFor();
    assert.deepEqual(errors, [], `${width}px ${theme}`);
    await context.close();
  }
  console.log('Purchase plans passed on desktop and phone, light and dark.');
} finally { await browser?.close(); if (server) await new Promise(done => server.close(done)); await rm(output, { recursive: true, force: true }); }
