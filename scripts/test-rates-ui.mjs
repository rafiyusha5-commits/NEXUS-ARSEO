// Exchange rates of «Расходы и себестоимость» (owner decision of 23.12.2026): the row over the expenses, the panel with
// a line, its days and a sum on a date, entering rates, how the sum of an expense became tenge. Real components,
// synthetic rates, Chromium. Usage: node scripts/test-rates-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-rates-ui-'));
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/rates.browser.tsx'), output: { path: output, filename: 'app.js' },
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
    const shot = async name => { if (process.argv[3]) { await mkdir(resolve(process.argv[3]), { recursive: true }); await page.screenshot({ path: join(resolve(process.argv[3]), `rates-${name}-${width}-${theme}.png`) }); } };
    const fits = async what => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px: ${what} fits the screen`);
    const phone = width < 700, bar = page.locator('.rate-bar'), drawer = page.locator('.doc-drawer'), chart = page.locator('.rate-chart');
    const address = () => { const at = new URL(page.url()); return at.pathname + at.search; };
    const id = n => `ad500000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
    const sent = async () => { await page.waitForFunction(() => document.getElementById('sent').textContent); return JSON.parse(await page.locator('#sent').textContent()); };
    const plain = async locator => (await locator.innerText()).replace(/\s+/g, ' ');

    // The row: both currencies with their change, the day; it opens the rates.
    await page.goto(`${url}/finance`); await bar.waitFor();
    assert.match(await plain(bar), /^1 € 500,00 ₸ ▼ ?(снизился на)? 1,54 1 ₽ 5,62 ₸ без изменений Нацбанк, 23 декабря Курсы и пересчёт ›$/);
    await shot('bar'); await fits('the row of rates');
    await bar.click(); await drawer.waitFor(); assert.equal(address(), '/finance?panel=rates');

    // The line, its sentence, a day under the pointer and by the keys, another period and currency.
    await chart.waitFor();
    assert.match(await chart.getAttribute('aria-label'), /^Евро к тенге с 24 ноября по 23 декабря: от /); assert.match(await plain(drawer.locator('.rate-says')), /^За 30 дней евро (подорожал|подешевел) на .* Оплата 10 000 € сейчас стоит примерно на .* ₸ (больше|меньше)\.$/);
    await shot('panel'); await fits('the panel of rates');
    const box = await chart.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width, 'the chart is inside the screen');
    const svg = await chart.locator('svg').evaluate(element => [element.getBoundingClientRect().width, element.parentElement.clientWidth]); assert.ok(Math.abs(svg[0] - svg[1]) <= 1, `the line takes the width of its column: ${svg}`);
    await page.mouse.move(box.x + 8, box.y + 60); assert.match(await plain(page.locator('.rate-tip')), /₸ ?24 ноября$/); await shot('day'); await page.mouse.move(0, 0); assert.equal(await page.locator('.rate-tip').count(), 0);
    await chart.focus(); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); assert.match(await plain(page.locator('.rate-tip')), /₸ ?21 декабря$/); await page.keyboard.press('ArrowRight'); assert.match(await plain(page.locator('.rate-tip')), /22 декабря$/);
    await drawer.getByRole('button', { name: '2 месяца' }).click(); assert.match(await chart.getAttribute('aria-label'), /с 25 октября по 23 декабря/);
    await drawer.getByRole('button', { name: /Рубль/ }).click(); assert.match(await chart.getAttribute('aria-label'), /^Рубль к тенге/); assert.match(await plain(drawer.locator('.rate-says')), /1 000 000 ₽|почти не изменился/);
    await drawer.getByRole('button', { name: /Евро/ }).click();

    // A sum on a date: the bank's rate of that day, the nearest earlier one, from tenge, what cannot be counted.
    const count = drawer.getByRole('region', { name: 'Пересчёт суммы' }), answer = count.getByRole('status'), when = count.getByLabel('На дату', { exact: true });
    assert.match(await plain(answer), /^5 000 000 ₸ По курсу Нацбанка 500,00\. Этот же курс Nexus возьмёт/);
    await count.getByLabel('Сумма', { exact: true }).fill('5 200'); await when.fill('2026-12-17'); assert.match(await plain(answer), /^2 628 080 ₸ По курсу банка 505,40\./); await shot('count');
    await count.getByLabel('Валюта').selectOption('KZT>EUR'); await when.fill('2026-12-23'); assert.match(await plain(answer), /^10,40 € По курсу Нацбанка 500,00\.$/);
    await when.fill('2026-01-05'); assert.match(await plain(answer), /Курса на 05\.01\.2026 в Nexus нет/); await count.getByLabel('Сумма', { exact: true }).fill('десять'); assert.equal(await plain(answer), 'Введите сумму.');

    // The days, the bank's rate beside the official; more of them on request.
    const days = drawer.locator('.rate-days tbody tr');
    assert.equal(await days.count(), 8); assert.match(await plain(days.first()), /^Сегодня ср 500,00 5,62$/); assert.match(await plain(days.nth(6)), /^17 декабря чт .* банк 505,40 /);
    await drawer.getByRole('button', { name: 'Показать ещё' }).click(); assert.equal(await days.count(), 22);

    // Entering: past days from the National Bank, a bank's rate by hand — on the currency of the screen.
    await drawer.getByText('Загрузить курсы Нацбанка').click(); await drawer.getByRole('button', { name: 'Загрузить курсы' }).click(); assert.deepEqual(await sent(), ['load', { from: '2026-09-14', to: '2026-10-14' }]);
    await drawer.getByText('Внести курс вручную').click(); await drawer.getByLabel('Курс за единицу').fill('505.4'); await shot('forms'); await fits('the forms'); await drawer.getByRole('button', { name: 'Сохранить курс' }).click();
    await page.waitForFunction(() => /"add"/.test(document.getElementById('sent').textContent));
    assert.deepEqual(await sent(), ['add', { base_currency_id: id(91), quote_currency_id: id(90), rate: '505.4', rate_date: '2026-12-23', source: 'bank', source_name: '' }]);
    assert.equal(await drawer.getByLabel('Курс за единицу').inputValue(), '505.4', 'a refusal of the database does not empty the form');
    await drawer.getByRole('link', { name: /Закрыть/ }).click(); assert.equal(address(), '/finance');

    // How the sum of an expense became tenge; the rates open on its day and close back to it.
    await page.goto(`${url}/finance?expense=${id(2)}`); const sum = drawer.locator('.rate-sum');
    assert.match(await plain(sum), /^5 200 € × 505,40 = 2 628 080 ₸ Курс банка за 17\.12\.2026, день расхода ›$/); await shot('expense'); await fits('the card of an expense');
    await sum.click(); await chart.waitFor(); assert.equal(address(), `/finance?panel=rates&currency=EUR&day=2026-12-17&back=${id(2)}`); assert.equal(await when.inputValue(), '2026-12-17');
    await page.keyboard.press('Escape'); await sum.waitFor(); assert.equal(address(), `/finance?expense=${id(2)}`);
    // No rate for the date: said before the employee presses «Распределить», and its days are offered for loading.
    await page.goto(`${url}/finance?expense=${id(3)}`); assert.match(await plain(drawer), /Курса на 01\.09\.2026 в Nexus нет: пока его нет, расход не распределить\. Курсы валют/);
    await drawer.getByRole('link', { name: 'Курсы валют' }).click(); await drawer.getByRole('button', { name: 'Загрузить курсы' }).click(); assert.deepEqual(await sent(), ['load', { at_back: id(3), from: '2026-08-26', to: '2026-09-01' }]);

    // The daily load has stopped: said in words, the missing days are ready to load. No rates at all.
    await page.goto(`${url}/finance?state=old`); assert.match(await plain(bar), /Нацбанк, 5 декабря: с тех пор курсы не загружались Загрузить курсы ›$/); if (phone) await shot('stopped'); await fits('stopped rates');
    await page.goto(`${url}/finance?state=old&panel=rates`); await drawer.getByRole('button', { name: 'Загрузить курсы' }).click(); assert.deepEqual(await sent(), ['load', { from: '2026-12-06', to: '2026-12-23' }]);
    await page.goto(`${url}/finance?state=none&panel=rates`); assert.match(await plain(bar), /^Курсов Нацбанка пока нет/); assert.match(await plain(drawer), /нет курса.*Для графика нужны курсы хотя бы за два дня.*Курсов пока нет/); await fits('no rates');

    // May only look: the same rates without the forms.
    await page.goto(`${url}/finance?rights=view&panel=rates`); await chart.waitFor(); assert.equal(await drawer.locator('form').count(), 0); assert.match(await plain(bar), /Курсы и пересчёт/);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Exchange rates: the row, the line, days, a sum on a date, entering, the sum of an expense and view rights passed on desktop and phone, light and dark.');
} finally { await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true }); }
