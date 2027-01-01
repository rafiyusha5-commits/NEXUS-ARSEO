// «Расходы и себестоимость» as a list of things to do (owner decision of 23.12.2026): what is left by shipment, the
// finished folded, a search, one thing after another, what each product gets before spreading, the landed cost checked
// against the declaration and the last time, rights. Real components, synthetic shipments and sums, Chromium.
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
    const phone = width < 700, rows = page.locator('.job-row'), groups = page.locator('.cost-group'), search = page.getByRole('searchbox', { name: 'Найти расход' }), drawer = page.locator('.doc-drawer');
    const address = () => { const at = new URL(page.url()); return at.pathname + at.search; };
    const id = n => `ac500000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
    const sent = async name => { await page.waitForFunction(name => document.getElementById('sent').textContent.startsWith(`["${name}"`), name); return JSON.parse(await page.locator('#sent').textContent())[1]; };
    const plain = async locator => (await locator.innerText()).replace(/\s+/g, ' ');
    const list = page.locator('.cost-list'), head = page.locator('.todo-head'), bigEnough = async (locator, what) => { const box = await locator.boundingBox(); assert.ok(box.height >= 40 && box.x >= 0 && box.x + box.width <= width + 1, `${width}px: ${what} can be pressed`); };

    // Only what waits for an action, in the order of the work; the shipments with work are open at once.
    await page.goto(`${url}/finance`);
    await groups.first().waitFor();
    assert.match(await plain(head), /^Осталось 7 дел 8 расходов по 4 поставкам Разобрать по порядку$/);
    assert.equal(await groups.count(), 3);
    assert.match(await plain(groups.nth(0)), /^SH-2026-0111 4 расхода на 4 656 480 ₸ распределить 2 расхода ▴/);
    const first = groups.nth(0).locator('.job-row');
    assert.deepEqual((await Promise.all([0, 1, 2, 3].map(n => plain(first.nth(n))))).map(text => text.replace(/^. /, '')), [
      'Перевозка ТОО «Пример-Транс Логистика и Экспедирование» · 19.12.2026 5 200 € 2 628 080 ₸ Распределить', 'Брокер ТОО «Пример-Брокер» · 18.12.2026 документ не приложен 120 000 ₸ Распределить',
      'Себестоимость посчитается, когда распределите ещё 2 расхода', 'Пошлина ТОО «Пример-Брокер» · 17.12.2026 618 400 ₸ Отметить оплату']);
    assert.equal(await first.count(), 4);
    assert.match(await plain(groups.nth(1)), /SH-2026-0112 .*утвердить себестоимость ▴ . Себестоимость рассчитана, проверьте по декларации 9 380 000 ₸ Проверить . Перевозка/);
    assert.match(await plain(groups.nth(2)), /^SH-2026-0114 1 расход на 90 000 ₸ посчитать себестоимость ▾$/, 'the third is folded');
    assert.deepEqual(await groups.locator('.job-steps').evaluateAll(all => all.map(item => item.querySelectorAll('.on').length)), [1, 3, 2]);
    await bigEnough(first.nth(0), 'a row'); await shot('list'); await fits('the list');
    const ready = groups.nth(0).getByRole('button', { name: /Готово: 1 расход, план: 1, отменено: 1/ });
    await ready.click(); assert.equal(await first.count(), 7); assert.match(await plain(first.nth(6)), /5 000 ₸ Отменён/); await fits('the finished ones'); if (width > 700) await shot('ready'); await ready.click();
    const finished = page.getByRole('button', { name: /Готово: 1 поставка/ });
    await finished.click(); assert.equal(await groups.count(), 4); assert.match(await plain(groups.nth(3)), /SH-2026-0113 .*✓ готово/); await finished.click(); assert.equal(await groups.count(), 3);

    // Calculating is one press on the row.
    await groups.nth(2).locator('.todo-fold').click(); await groups.nth(2).getByRole('button', { name: /Себестоимость.*Рассчитать/ }).click();
    assert.deepEqual(await sent('calculate'), { shipment_id: id(54), target_currency_id: id(90), at_cost: id(54) }); assert.equal(address(), '/finance');

    // Search: by the shipment, the sum and what is next.
    await search.fill('410 000'); assert.equal(await rows.count(), 1); assert.match(await plain(groups.first()), /SH-2026-0113/, 'a finished shipment is found too');
    await search.fill('распределить'); assert.equal(await rows.count(), 2); assert.match(await plain(page.locator('.journal-found')), /Найдено: 2 расхода/); await fits('found');
    await search.fill('шоколад'); assert.equal(await rows.count(), 0); assert.match(await plain(page.locator('.journal-found')), /ничего не найдено/);
    await page.getByRole('button', { name: 'Показать все расходы' }).click(); assert.equal(await groups.count(), 3); assert.equal(await page.locator('.journal-found').isVisible(), false);

    // «Разобрать по порядку»: the document beside the data, what each product gets before the button is pressed.
    await page.getByRole('link', { name: 'Разобрать по порядку' }).click(); await drawer.waitFor();
    assert.equal(address(), `/finance?expense=${id(1)}`); await drawer.locator('.doc-sheet img').waitFor();
    assert.match(await plain(drawer), /Перевозка, 5 200 € .*1 из 7.*Поставка SH-2026-0111 .*Хельсинки — Актобе.*5 200 € × 505,40 = 2 628 080 ₸/);
    const parts = drawer.locator('.spread-parts li'), price = async n => (await plain(parts.nth(n).locator('b')));
    assert.equal(await parts.count(), 6); assert.match(await plain(parts.nth(0)), /^Печенье овсяное с клюквой 120 г 600 704 ₸$/);
    await shot('card'); await fits('the card');
    await drawer.getByRole('button', { name: 'Показать ещё 1 товар' }).click(); assert.equal(await parts.count(), 7);
    assert.equal(Math.round((await parts.locator('b').allInnerTexts()).reduce((sum, text) => sum + Number(text.replace(/[^\d,]/g, '').replace(',', '.')), 0) * 100), 262808000, 'the parts add up to the expense');
    const way = name => drawer.getByRole('radio', { name });
    await way('По объёму').check(); assert.notEqual(await price(0), '600 704 ₸');
    await way('По весу').check(); assert.match(await plain(drawer), /Не хватает веса: 1007\. Заполните карточку товара/); assert.equal(await drawer.getByRole('button', { name: 'Распределить', exact: true }).isDisabled(), true); await fits('a missing weight');
    await way('По стоимости').check();
    await bigEnough(drawer.getByRole('button', { name: 'Распределить', exact: true }), 'the step'); await drawer.getByRole('button', { name: 'Распределить', exact: true }).click();
    assert.deepEqual(await sent('allocate'), { p_expense_id: id(1), at_expense: id(1), at_next: `expense:${id(2)}`, method: 'by_value', target_currency_id: id(90) });
    assert.equal(await way('По стоимости').isChecked(), true, 'a refusal would leave what was chosen');
    // Rare things are folded, and stay in the card.
    await drawer.getByText('Другая валюта себестоимости').click(); await drawer.locator('select[name=target_currency_id]').selectOption({ label: 'EUR' }); assert.equal(await parts.count(), 0); assert.match(await plain(drawer), /видно только для обычной валюты/);
    await drawer.getByText('Отменить расход').first().click(); await drawer.getByLabel('Причина отмены').fill('внесён дважды'); await fits('cancelling');
    await drawer.getByRole('button', { name: 'Отменить расход' }).click(); assert.deepEqual(await sent('cancel'), { p_expense_id: id(1), at_expense: id(1), reason: 'внесён дважды' });

    // ‹ › walk over the things to do; the last expense leads to the landed cost.
    assert.equal(await drawer.getByRole('link', { name: 'Предыдущее дело' }).count(), 0);
    await bigEnough(drawer.getByRole('link', { name: 'Следующее дело' }), 'the next'); await drawer.getByRole('link', { name: 'Следующее дело' }).click(); await drawer.getByText('2 из 7').waitFor();
    assert.equal(address(), `/finance?expense=${id(2)}`); assert.match(await plain(drawer), /не приложен документ\. Сверьте сумму по бумаге/);
    await drawer.getByRole('link', { name: /Закрыть/ }).click(); await page.waitForURL(`${url}/finance`);
    await page.goto(`${url}/finance?expense=${id(3)}`); assert.match(await plain(drawer), /нет доступа к нему.*Распределено 618 400 ₸, по весу/);
    await drawer.getByText('Распределить заново').click(); assert.equal(await way('По весу').isChecked(), true); await way('По количеству').check(); await drawer.getByRole('button', { name: 'Пересчитать' }).click();
    assert.deepEqual(await sent('allocate'), { p_expense_id: id(3), at_expense: id(3), method: 'by_quantity', target_currency_id: id(90) }, 'a second spreading stays in the card');
    await drawer.getByRole('button', { name: 'Отметить оплату' }).click(); assert.equal((await sent('pay')).at_next, `cost:${id(52)}`);
    await page.goto(`${url}/finance?expense=${id(5)}`); assert.match(await plain(drawer), /Причина отмены внесён дважды/); assert.equal(await drawer.locator('form, .job-nav').count(), 0);
    await page.goto(`${url}/finance?expense=${id(7)}`); assert.match(await plain(drawer), /✓ Распределён и оплачен/);

    // The landed cost is checked like a document: the declaration, the parts, each product against the last time.
    await page.goto(`${url}/finance?shipment=${id(52)}`); assert.equal(await groups.count(), 1); assert.match(await plain(head), /^Осталось 2 дела/);
    await page.getByRole('link', { name: /Себестоимость.*Проверить/ }).click(); await drawer.waitFor(); assert.equal(address(), `/finance?shipment=${id(52)}&cost=${id(52)}`);
    await drawer.locator('.cost-sheet img').waitFor();
    assert.match(await plain(drawer), /1 из 2.*Декларация 00000\/101226\/0000001 от 10\.12\.2026 Себестоимость поставки 9 380 000 ₸ Товар 9 000 000 ₸ курс 505,4 на дату таможенной декларации 10\.12\.2026 Расходы 380 000 ₸ 4,2 % к цене товара .*факт ниже плана на 20 000 ₸/);
    const units = drawer.locator('.cost-units tbody tr');
    assert.deepEqual(await Promise.all([0, 1, 2].map(n => plain(units.nth(n)))), ['Печенье овсяное с клюквой 120 г 1001 · 10 000 ед. 921,40 ₸ 938,12 ₸ +1,8 %', 'Мармелад фруктовый 200 г 1002 · 10 000 ед. 540,00 ₸ 612,50 ₸ +13,4 %, проверьте', 'Шоколад молочный 100 г 1003 · 10 000 ед. — 45,1234 ₸']);
    assert.equal(await drawer.locator('.is-big').count(), 1);
    await shot('cost'); await fits('the landed cost');
    await drawer.getByText('Из чего сложились расходы').click(); assert.match(await plain(drawer), /Перевозка 300 000 ₸ Брокер 80 000 ₸/);
    await drawer.getByText('Подробно по товарам').click(); assert.match(await plain(drawer), /1001 · 9 800 ед\. по приёмке или карточке, расчёт на 10 000 ед\. по отгрузке поставщика/);
    await drawer.getByText('Прошлые версии: 1').click(); await drawer.getByText('Версия 1: 9 370 000 ₸').click(); await fits('an earlier version');
    await bigEnough(drawer.getByRole('button', { name: 'Всё верно, утвердить' }), 'the approval'); await drawer.getByRole('button', { name: 'Всё верно, утвердить' }).click();
    assert.deepEqual(await sent('approve'), { p_calculation_id: id(64), at_cost: id(52), at_shipment: id(52), at_next: `expense:${id(6)}` });
    await page.keyboard.press('Escape'); await page.waitForURL(new RegExp(`shipment=${id(52)}$`));
    // Without a declaration that has a date it cannot be approved, and the card says what to do.
    for (const [declaration, text] of [['none', /Таможенной декларации у поставки нет.*Утвердить пока нельзя.*Загрузите таможенную декларацию с датой/], ['undated', /без даты: курс по ней не берётся.*Утвердить пока нельзя.*Укажите дату в карточке декларации/], ['dated', /от 10\.12\.2026.*Утвердить пока нельзя.*декларация с датой привязана к каждой машине/]]) {
      await page.goto(`${url}/finance?cost=${id(52)}&declaration=${declaration}`); await drawer.waitFor(); assert.match(await plain(drawer), text); assert.equal(await drawer.getByRole('button', { name: 'Всё верно, утвердить' }).count(), 0); await fits(`declaration ${declaration}`);
    }
    await page.goto(`${url}/finance?cost=${id(54)}`); await drawer.getByRole('button', { name: 'Рассчитать себестоимость' }).click(); assert.deepEqual(await sent('calculate'), { at_cost: id(54), shipment_id: id(54), target_currency_id: id(90) });
    await page.goto(`${url}/finance?cost=${id(51)}`); await drawer.waitFor(); assert.match(await plain(drawer), /Сначала распределите ещё 2 расхода/); assert.equal(await drawer.locator('form').count(), 0);

    // Rights: only one's own things are counted; without rights — the same list without buttons.
    await page.goto(`${url}/finance?rights=pay`); await groups.first().waitFor(); assert.match(await plain(head), /^Осталось 3 дела/); assert.deepEqual([...new Set(await list.locator('.todo-action').allInnerTexts())], ['Отметить оплату']);
    await page.goto(`${url}/finance?rights=view&expense=${id(1)}`); await drawer.waitFor();
    assert.match(await plain(head), /^Расходы по поставкам 8 расходов по 4 поставкам, 5 ждут действия$/);
    assert.equal(await page.locator('.job-row .todo-action, .job-later, .doc-drawer form, .job-nav').count(), 0); assert.match(await plain(drawer), /Следующий шаг делает сотрудник с правом рассчитывать себестоимость/);
    if (phone) await shot('view');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Expense list: things to do, search, one after another, spreading, landed cost and rights passed on desktop and phone, light and dark.');
} finally { await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true }); }
