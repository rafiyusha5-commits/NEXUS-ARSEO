// «Закупки → Заказ поставщику» (202612110200), the real view and calculation with a synthetic supplier: what to order
// first, boxes and pallets, edits move the totals, no recommendation without settings; no horizontal scroll on a phone.
// Usage: node scripts/test-supplier-order-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-supplier-order-ui-'));
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/supplier-order.browser.tsx'), output: { path: output, filename: 'app.js' },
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
  for (const width of [1440, 390]) {
    for (const variant of ['', '?nosettings=1']) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
      await page.goto(`${url}/${variant}`); await page.getByRole('heading', { name: 'Заказ поставщику', exact: true }).waitFor();
      const skus = () => page.locator('tbody tr td:first-child a').allInnerTexts();
      const total = () => page.getByLabel('Итог заказа').innerText();
      if (variant === '') {
        assert.match(await page.getByLabel('Условия расчёта').innerText(), /Всё приходит в Актобе[\s\S]*От заказа до прихода в Актобе — 30 дн\. \(подготовка 10 \+ доставка и таможня 20\)[\s\S]*на склады — 5 дн\. Заказ на 30 дн\. продаж/);
        // Missing the most first: P3 1200 pieces, P1 55; P2 has enough and is shown only among all products.
        assert.deepEqual(await skus(), ['OR-P3', 'OR-P1']);
        const rows = await page.locator('tbody tr').allInnerTexts();
        assert.match(rows[0], /кратность: паллета по 600 шт\.[\s\S]*Рекомендуем: 2 паллеты \(1\s200 шт\.\)/);
        assert.match(rows[1], /Рекомендуем: 5 коробов \(60 шт\.\)[\s\S]*в пути без надёжной даты 50 шт\. — не считается[\s\S]*3 в день[\s\S]*Актобе 2 · Алматы 1[\s\S]*185 шт\.[\s\S]*130 шт\.[\s\S]*Актобе: 20 шт\.[\s\S]*Алматы: 35 шт\./);
        // 1200 + 60 = 1260 pieces; pallets 2 + 0,1; trucks 1260 / 19 800 = 6,4 %.
        assert.match(await total(), /1\s260 шт\.[\s\S]*товаров 2 · паллет 2,1 · машина на 6 %/);
        // The employee orders 30 boxes of P1: 1200 + 360 = 1560 pieces, 2,6 pallets, 7,9 % of a truck.
        await page.getByLabel('Заказать, коробов').fill('30');
        assert.match(await total(), /1\s560 шт\.[\s\S]*паллет 2,6 · машина на 8 %/);
        assert.match(await page.locator('tbody tr').nth(1).innerText(), /= 360 шт\., 1,8 % машины/);
        // «В план закупок» sends the quantities as they are now: P3 2 pallets, P1 30 boxes; an error stays with them.
        const send = page.getByRole('button', { name: 'В план закупок (2)' });
        await page.getByLabel('Основание').fill('Заказ на январь');
        await send.click();
        await page.getByRole('alert').waitFor();
        assert.match(await page.getByRole('alert').innerText(), /уже в незавершённом плане закупок/);
        const sent = await page.evaluate(() => window.planSent);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].name, 'Заказ Order supplier Oy от 11.12.2026');
        assert.equal(sent[0].horizon, '65');
        assert.equal(sent[0].reason, 'Заказ на январь');
        assert.equal(sent[0].request, 'cd900000-0000-4000-8000-000000000001');
        assert.deepEqual(JSON.parse(sent[0].lines).map(l => [l.productId.slice(-1), l.unit, l.units, l.recommendedUnits]), [['1', 'box', 30, 5], ['3', 'pallet', 2, 2]]);
        assert.equal(await page.getByLabel('Заказать, коробов').inputValue(), '30', 'the edits stay after an error');
        await page.getByRole('button', { name: 'Вернуть рекомендации' }).click();
        assert.match(await total(), /1\s260 шт\./);
        await page.getByRole('button', { name: 'Все товары поставщика' }).click();
        assert.deepEqual(await skus(), ['OR-P3', 'OR-P1', 'OR-P2']);
        assert.equal(await page.getByRole('button', { name: 'Все товары поставщика' }).getAttribute('aria-pressed'), 'true');
        assert.notEqual(await page.getByRole('button', { name: 'Все товары поставщика' }).evaluate(node => getComputedStyle(node).backgroundColor),
          await page.getByRole('button', { name: 'Что заказать' }).evaluate(node => getComputedStyle(node).backgroundColor), 'the chosen view is marked');
        assert.match(await page.locator('tbody tr').nth(2).innerText(), /Рекомендуем: не заказывать/);
        if (width === 390) {
          const cell = await page.locator('tbody tr').first().locator('td').first().boundingBox();
          const wrap = await page.locator('.import-table-wrap').boundingBox();
          assert.ok(cell && wrap && cell.x + cell.width <= wrap.x + wrap.width + 1, `the product, recommendation and quantity fit the phone: ${JSON.stringify({ cell, wrap })}`);
        }
      } else {
        assert.match(await page.getByLabel('Условия расчёта').innerText(), /подготовка 14 \+ доставка и таможня 30[\s\S]*Настройки поставщика ещё не сохранены/);
        const rows = await page.locator('tbody tr').allInnerTexts();
        assert.equal(rows.length, 3, 'every product with its blocker');
        assert.match(rows[0], /Сохраните настройки поставщика/);
        assert.equal(await page.getByLabel('Заказать, коробов').count(), 0, 'no quantity without saved settings');
        assert.ok(await page.getByRole('button', { name: 'В план закупок' }).isDisabled(), 'nothing to send without saved settings');
        assert.match(await total(), /пусто/);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `no horizontal scroll at ${width} ${variant}`);
      if (process.argv[3] && variant === '') {
        await mkdir(resolve(process.argv[3]), { recursive: true });
        await page.screenshot({ path: join(resolve(process.argv[3]), `supplier-order-${width}.png`), fullPage: true });
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  }
  console.log('PASS supplier order UI: what to order first, boxes and pallets, edits move the totals, «В план закупок» sends them and keeps them on an error, no recommendation without settings, phone');
} finally {
  await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true });
}
