// Partial shipment (202612230100) with invented data: the form shows only what falls short, asks for the date only when
// something is brought later, sends the decisions; the order after the split; «Недопоставки»; no scroll on a phone.
// Usage: node scripts/test-partial-shipment-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-partial-shipment-ui-'));
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/partial-shipment.browser.tsx'), output: { path: output, filename: 'app.js' },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) })],
    resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { '@': join(root, 'src'), 'next/link$': join(root, 'tests/ui/next-link.mock.tsx') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: join(root, 'scripts/test-tsx-loader.mjs') }] },
  }, (error, stats) => error || stats.hasErrors() ? fail(error || Error(stats.toString({ all: false, errors: true }))) : done()));
  const js = await readFile(join(output, 'app.js'));
  const css = (await readFile(join(root, 'src/app/globals.css'), 'utf8')).replace(/@import[^;]+;/g, '');
  const font = await readFile(join(root, 'src/app/fonts/GolosText-Variable.ttf'));
  const fonts = '@font-face{font-family:FixtureBody;src:url(/font.ttf);font-weight:400 700}:root{--font-body:FixtureBody;--font-display:FixtureBody}body{font-family:FixtureBody,sans-serif;margin:0}';
  server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    if (request.url === '/font.ttf') { response.setHeader('Content-Type', 'font/ttf'); response.end(font); }
    else if (request.url === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(js); }
    else { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(`<!doctype html><html lang="ru"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${fonts}${css}</style><div id="root"></div><script src="/app.js"></script></html>`); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.NEXUS_TEST_BROWSER_CHANNEL ? { channel: process.env.NEXUS_TEST_BROWSER_CHANNEL } : {}) });
  const numbers = text => text.replace(/[\u00a0\u202f]/g, ' ');
  for (const width of [1440, 390]) {
    const errors = [];
    const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    const show = async query => {
      const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
      await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
      await page.goto(`${url}/?${query}`); await page.locator('h1').waitFor();
      return page;
    };
    const done = async (page, name) => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `no horizontal scroll at ${width}: ${name}`);
      if (process.argv[3]) { await mkdir(resolve(process.argv[3]), { recursive: true }); await page.screenshot({ path: join(resolve(process.argv[3]), `partial-${name}-${width}.png`), fullPage: true }); }
      await page.close();
    };

    let page = await show('screen=order');
    const line = sku => page.locator('.partial-line', { hasText: sku });
    const submit = () => page.getByRole('button', { name: 'Разделить заказ' });
    assert.equal(await page.locator('.partial-line').count(), 2, 'only what falls short');
    assert.equal(await line('ТЕСТ-001').getByRole('spinbutton').inputValue(), '80', 'suggests what is there');
    assert.match(await line('ТЕСТ-001').innerText(), /заказано 100 кор\. · можно отгрузить 80 кор\.[\s\S]*Остаток 20 кор\./);
    await line('ТЕСТ-002').getByRole('combobox').selectOption({ label: 'Закрыть: нет на складе' });
    await page.getByLabel('Когда довезём остаток').fill('2027-01-10');
    await done(page, 'form');
    page = await show('screen=order');
    await page.getByRole('button', { name: 'Показать остальные товары: 2' }).click();
    assert.equal(await page.locator('.partial-line').count(), 4);
    assert.match(await line('ТЕСТ-003').innerText(), /уходит всё/);
    await line('ТЕСТ-002').getByRole('combobox').selectOption('out_of_stock');
    await line('ТЕСТ-003').getByRole('spinbutton').fill('39.5');
    await line('ТЕСТ-003').getByRole('combobox').selectOption('other');
    await line('ТЕСТ-001').getByRole('spinbutton').fill('101');
    assert.equal(await submit().isDisabled(), true, 'more than ordered is not sent');
    await line('ТЕСТ-001').getByRole('spinbutton').fill('80');
    // The date is asked while something is brought later; the note — for «другая причина».
    await submit().click();
    assert.equal(await page.locator('[data-sent]').textContent(), '', 'not sent without the date');
    await page.getByLabel('Когда довезём остаток').fill('2027-01-10');
    await submit().click();
    assert.equal(await page.locator('[data-sent]').textContent(), '', 'not sent without the note');
    await page.getByLabel('Комментарий').fill('Повреждена упаковка');
    await submit().click();
    await page.locator('[data-sent]:not(:empty)').waitFor({ state: 'attached' });
    const sent = JSON.parse(await page.locator('[data-sent]').textContent());
    assert.equal(sent.remainder_date, '2027-01-10'); assert.equal(sent.note, 'Повреждена упаковка');
    assert.deepEqual(JSON.parse(sent.lines).map(x => [x.item_id.at(-1), x.quantity, x.left, x.choice]), [['1', 100, 80, 'later'], ['2', 20, 0, 'out_of_stock'], ['3', 40, 39.5, 'other']]);
    // A refusal of the database comes back to the same form: it still shows what was chosen, not its first options.
    await page.waitForTimeout(150);
    assert.deepEqual(await Promise.all(['ТЕСТ-002', 'ТЕСТ-003'].map(sku => line(sku).getByRole('combobox').inputValue())), ['out_of_stock', 'other']);
    assert.equal(await page.locator('[name=remainder_date]').inputValue(), '2027-01-10');
    await page.close();

    page = await show('screen=order');
    await line('ТЕСТ-001').getByRole('combobox').selectOption('out_of_stock');
    await line('ТЕСТ-002').getByRole('combobox').selectOption('customer_refused');
    assert.equal(await page.getByLabel('Когда довезём остаток').count(), 0, 'no date when nothing is brought later');
    await page.close();
    page = await show('screen=order&full=1');
    assert.equal(await submit().isDisabled(), true, 'nothing to split');
    await page.getByRole('spinbutton').fill('0');
    assert.match(await page.locator('form').innerText(), /перенесите дату отгрузки или отмените заказ/);
    assert.equal(await submit().isDisabled(), true, 'an empty shipment is not a partial one');
    await page.close();

    page = await show('screen=done');
    assert.match(await page.locator('.fold-notice').innerText(), /Остаток довезём позже: SO-2026-000124 — ждёт товара, план 10\.01\.2027/);
    assert.equal(await page.locator('.fold-notice a').getAttribute('href'), '/sales/r1');
    assert.match(await page.locator('.reference-row').first().innerText(), /было 100 кор\. · отгружаем 80 кор\.[\s\S]*20 кор\.[\s\S]*довезти позже · SO-2026-000124, ждёт товара · Машина придёт 8 января/);
    assert.match(await page.locator('.reference-row').nth(1).innerText(), /закрыто: нет на складе/);
    await done(page, 'order');
    page = await show('screen=done&cancelled=1');
    assert.match(await page.locator('.fold-notice').innerText(), /отмените и его/);
    await page.close();

    page = await show('screen=report');
    assert.match(numbers(await page.locator('.summary-card').first().innerText()), /3[\s\S]*348 000 KZT/);
    const states = await page.locator('tbody td:last-child .status').allInnerTexts();
    assert.equal(await page.locator('.shortage-brief').first().isVisible(), width === 390, 'the result fits the first column of a phone');
    assert.deepEqual(states, ['Ждёт товара', 'Не довезли', 'Довезли позже', 'Покупатель отказался']);
    assert.equal(await page.getByRole('link', { name: 'По покупателям' }).getAttribute('href'), '?view=customers&from=2026-12-01&to=2026-12-23');
    await done(page, 'report');
    page = await show('screen=report&view=customers');
    assert.match(numbers(await page.locator('tbody tr').first().innerText()), /Сеть «Пример»\s+1\s+строк: 2\s+198 000 KZT[\s\S]*ждёт товара: 1[\s\S]*не довезли: 1/);
    await done(page, 'customers');
    page = await show('screen=report&view=products');
    assert.match(numbers(await page.locator('tbody tr').first().innerText()), /ТЕСТ-001 · Конфеты[\s\S]*2\s+40 кор\.\s+300 000 KZT/);
    await page.close();
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('PASS partial shipment UI: what falls short, date and note only when needed, the decisions sent; the order after it; shortages by order, buyer and product; no horizontal scroll on a phone');
} finally {
  await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true });
}
