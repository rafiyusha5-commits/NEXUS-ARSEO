// «Продажи → Перестали заказывать» (202612071400), the real list with the synthetic customers of the SQL test: who needs
// a call, every customer, «мои клиенты»; the reason in words; on a phone the page has no horizontal scroll.
// Usage: node scripts/test-lapsed-customers-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-lapsed-customers-ui-'));
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/lapsed-customers.browser.tsx'), output: { path: output, filename: 'app.js' },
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
    for (const variant of ['', '?show=all', '?mine=1']) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
      await page.goto(`${url}/${variant}`); await page.getByRole('heading', { name: 'Перестали заказывать', exact: true }).waitFor();
      const names = await page.locator('tbody tr td:first-child a').allInnerTexts();
      if (variant === '') {
        assert.deepEqual(names, ['ТОО «Перестал» с длинным названием для проверки переноса', 'Euro customer', 'Задерживается', 'Неровный']);
        assert.equal(await page.getByRole('link', { name: 'Требуют внимания' }).getAttribute('aria-current'), 'page');
        const first = await page.locator('tbody tr').first().innerText();
        assert.match(first, /Перестал заказывать[\s\S]*раз в 10 дней[\s\S]*последний заказ 19\.08\.2026, 110 дней назад — в 11 раз дольше обычного; ждали к 29\.08\.2026[\s\S]*152\s200 ₸[\s\S]*Менеджер ритма/);
        assert.match(await page.locator('tbody tr').nth(1).innerText(), /нет цены или курса/);
        assert.match(await page.locator('.summary-card').nth(2).innerText(), /811\s733 ₸[\s\S]*без оценки \(нет цены или курса\): 1/);
        assert.equal(await page.getByRole('link', { name: 'Мои клиенты' }).getAttribute('href'), '/sales/lapsed-customers?mine=1');
      } else if (variant === '?show=all') {
        assert.equal(names.length, 6);
        assert.match(await page.locator('tbody tr').nth(4).innerText(), /Готовит заказ[\s\S]*черновик нового заказа от 05\.12\.2026/);
        assert.equal(await page.getByRole('link', { name: 'Требуют внимания' }).getAttribute('href'), '/sales/lapsed-customers');
      } else {
        assert.deepEqual(names, ['ТОО «Перестал» с длинным названием для проверки переноса', 'Неровный'], 'only the customers whose last order is mine');
        assert.equal(await page.getByRole('link', { name: '✓ Мои клиенты' }).getAttribute('href'), '/sales/lapsed-customers');
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `no horizontal scroll at ${width} ${variant}`);
      if (process.argv[3] && variant === '') {
        await mkdir(resolve(process.argv[3]), { recursive: true });
        await page.screenshot({ path: join(resolve(process.argv[3]), `lapsed-customers-${width}.png`), fullPage: true });
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  }
  console.log('PASS lapsed customers UI: who needs a call, every customer, my customers; reasons in words; no horizontal scroll on a phone');
} finally {
  await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true });
}
