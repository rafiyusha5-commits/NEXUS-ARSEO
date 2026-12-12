// «Закупки → Хватит ли товара» (202612110100), the real list and card with synthetic products: urgent first, the article
// search, the date of the complete history, the card; on a phone the page has no horizontal scroll.
// Usage: node scripts/test-stock-cover-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-stock-cover-ui-'));
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/stock-cover.browser.tsx'), output: { path: output, filename: 'app.js' },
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
  const rowsText = page => page.locator('tbody tr').allInnerTexts();
  for (const width of [1440, 600, 390]) {
    for (const variant of width === 600 ? [''] : ['', '?show=all', '?q=fz-1001', '?unconfirmed=1', '?card=1']) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
      await page.goto(`${url}/${variant}`); await page.getByRole('heading', { name: 'Хватит ли товара', exact: true }).waitFor();
      const skus = await page.locator('tbody tr td:first-child a').allInnerTexts();
      if (variant === '') {
        assert.deepEqual(skus, ['CV-P1', 'CV-P3', 'CV-P2'], 'out, gap, no conversion — the most urgent first');
        const rows = await rowsText(page);
        assert.match(rows[0], /Запас Астана[\s\S]*Нет в наличии[\s\S]*нет сейчас[\s\S]*0,7 в день/);
        assert.match(rows[1], /Запас Алматы[\s\S]*Закончится до прихода[\s\S]*на 5 дней, закончится 16\.12\.2026; следующий приход 21\.12\.2026/);
        assert.match(rows[2], /Нет пересчёта упаковки[\s\S]*в единицах без пересчёта в штуки/);
        if (width < 700) {
          // On a phone the state is in view without scrolling the table.
          const badge = await page.locator('tbody tr').first().locator('.status').boundingBox();
          assert.ok(badge && badge.x + badge.width <= width, `state visible on a phone: ${JSON.stringify(badge)}`);
          const cell = await page.locator('tbody tr').nth(1).locator('td').first().boundingBox();
          const wrap = await page.locator('.import-table-wrap').boundingBox();
          assert.ok(cell && wrap && cell.x + cell.width <= wrap.x + wrap.width + 1, `the first column fits the phone: ${JSON.stringify({ cell, wrap })}`);
        }
        assert.match(await page.locator('.summary-card').nth(0).innerText(), /Нет в наличии\s*1/);
        assert.match(await page.locator('.summary-card').nth(1).innerText(), /Закончится до прихода\s*1/);
        assert.match(await page.getByLabel('Полнота истории продаж').innerText(), /за 20 дней: 21\.11\.2026–10\.12\.2026 \(с даты полной истории 21\.11\.2026\)[\s\S]*Продажи в Nexus полные с 21\.11\.2026 — указал\(а\) Планировщик запаса/);
        assert.equal(await page.getByRole('link', { name: 'Требуют внимания' }).getAttribute('aria-current'), 'page');
        assert.equal(await page.getByRole('link', { name: 'CV-P3' }).getAttribute('href'), '/replenishment/stock/cf300000-0000-4000-8000-000000000003');
      } else if (variant === '?show=all') {
        assert.deepEqual(skus, ['CV-P1', 'CV-P3', 'CV-P2', 'CV-P1', 'CV-P4']);
        const rows = await rowsText(page);
        // Almaty: 160 + 60 today, 200 on 21.12; 1,5 a day; orders 12 today and 30 on 13.12 — lasts 280 days.
        assert.match(rows[3], /Хватает[\s\S]*на 280 дней, закончится 17\.09\.2027[\s\S]*130 шт\.[\s\S]*на складе 160 шт\., резерв 30 шт\.[\s\S]*260 шт\.[\s\S]*первый 11\.12\.2026[\s\S]*без надёжной даты 65 шт\.[\s\S]*1,5 в день[\s\S]*заказы 42 шт\./);
        assert.match(rows[4], /Нет продаж[\s\S]*продаж и заказов нет/);
      } else if (variant === '?q=fz-1001') {
        assert.deepEqual(skus, ['CV-P1', 'CV-P1'], 'the supplier article finds the product at both warehouses, in any state');
        assert.equal(await page.getByRole('link', { name: 'Требуют внимания' }).count(), 0);
        assert.equal(await page.getByRole('heading', { name: 'Поиск товара' }).count(), 1);
      } else if (variant === '?unconfirmed=1') {
        assert.match(await page.getByLabel('Полнота истории продаж').innerText(), /за 56 дней[\s\S]*Не указано, с какой даты в Nexus все продажи[\s\S]*\[форма даты полной истории\]/);
      } else {
        assert.equal(await page.getByRole('heading', { name: 'CV-P1 · Товар запаса с длинным названием для проверки переноса строки' }).count(), 1);
        const text = await page.locator('main').innerText();
        assert.match(text, /короб 12 шт\. · артикул поставщика FZ-1001 · штрихкод 4600000000017/);
        assert.match(await page.locator('.summary-card').nth(0).innerText(), /Запас Алматы\s*Хватает\s*на 280 дней, закончится 17\.09\.2027/);
        assert.match(await page.locator('.summary-card').nth(1).innerText(), /Запас Астана\s*Нет в наличии\s*нет сейчас/);
        assert.match(text, /опаздывает 50 шт\.[\s\S]*без даты 15 шт\.[\s\S]*не подтверждено поставщиком 80 шт\./);
        assert.match(text, /Срок истёк/);
        assert.match(text, /54,79 %/);
        assert.match(text, /дата прошла — не считается, уточните/);
        assert.match(text, /машина прибыла, ещё не принята/);
        assert.match(text, /заказано, поставщик не подтвердил — не считается/);
        assert.match(text, /нет даты прибытия — не считается/);
        assert.match(text, /CV-O2[\s\S]*Зарезервирован[\s\S]*06\.12\.2026[\s\S]*дата прошла/);
        // 13 weeks from 14.09, the latest first; weeks before 21.11 are incomplete.
        const weeks = await page.locator('section', { hasText: 'Продажи по неделям' }).locator('tbody tr').allInnerTexts();
        assert.equal(weeks.length, 13);
        assert.match(weeks[0], /с 07\.12\.2026\s+10\s+14\s+24/);
        assert.match(weeks[2], /с 23\.11\.2026/);
        assert.doesNotMatch(weeks[2], /неполные/);
        assert.match(weeks[3], /с 16\.11\.2026[\s\S]*неполные данные/);
        assert.equal(await page.getByRole('link', { name: 'CV-IMP-NODATE' }).getAttribute('href'), '/shipments/cf600000-0000-4000-8000-000000000004');
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `no horizontal scroll at ${width} ${variant}`);
      if (process.argv[3] && width !== 600 && (variant === '' || variant === '?card=1')) {
        await mkdir(resolve(process.argv[3]), { recursive: true });
        await page.screenshot({ path: join(resolve(process.argv[3]), `stock-cover${variant ? '-card' : ''}-${width}.png`), fullPage: true });
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  }
  console.log('PASS stock cover UI: urgent first, the article search, the history date, the card of a product; no horizontal scroll on a phone');
} finally {
  await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true });
}
