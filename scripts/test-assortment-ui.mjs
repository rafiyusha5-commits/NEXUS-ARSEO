// «Аналитика → Ассортимент» (202612071300), real React views with the synthetic scenario of the SQL test: ABC classes
// and the stock that does not sell, with and without purchase prices; on a phone the page has no horizontal scroll
// (the tables scroll inside their frame).
// Usage: node scripts/test-assortment-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-assortment-ui-'));
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/assortment.browser.tsx'), output: { path: output, filename: 'app.js' },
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
    for (const variant of ['', '?view=idle', '?amounts=0', '?view=idle&amounts=0']) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
      await page.goto(`${url}/${variant}`); await page.getByRole('heading', { name: 'Ассортимент', exact: true }).waitFor();
      const amounts = !variant.includes('amounts=0');
      if (!variant.includes('view=idle')) {
        const classes = await page.locator('tbody tr td:first-child').allInnerTexts();
        assert.deepEqual(classes, ['A', 'A', 'A', 'B', 'C']);
        assert.match(await page.locator('.summary-card').first().innerText(), /Класс A[\s\S]*3 товара[\s\S]*60 % ассортимента · 91 % выручки/);
        assert.equal(await page.getByRole('columnheader', { name: 'Прибыль' }).count(), amounts ? 1 : 0, 'profit only with purchase prices');
        assert.equal(await page.getByRole('navigation', { name: 'Основа анализа' }).count(), amounts ? 1 : 0, 'ABC by profit only with purchase prices');
        if (amounts) assert.equal(await page.locator('tbody tr').last().locator('.status-danger').innerText(), 'убыток');
        assert.equal(await page.locator('tbody tr').first().locator('td').last().getAttribute('class'), 'danger-text', 'a class A product out of stock is marked');
        assert.equal(await page.locator('tr.has-error').count(), 1, 'a product with incomplete lines is marked');
      } else {
        const kinds = await page.locator('tbody tr td:first-child').allInnerTexts();
        assert.deepEqual(kinds, ['Лишний запас', 'Не продаётся']);
        assert.match(await page.locator('tbody tr').nth(1).innerText(), /не отгружался с прихода 29\.08\.2026 \(100 дн\.\)[\s\S]*есть карантин или блок/);
        assert.match(await page.locator('tbody tr').first().innerText(), /запаса на 117 нед\.[\s\S]*складов: 2 · уже в промо или распродаже/);
        assert.equal(await page.getByRole('columnheader', { name: 'Себестоимость, ₸' }).count(), amounts ? 1 : 0, 'money only with purchase prices');
        assert.match(await page.locator('.summary-card').first().innerText(), amounts ? /350\s000 ₸[\s\S]*1 товар · 70 шт\./ : /1 товар\n/);
        assert.equal(await page.getByRole('link', { name: '8 недель' }).getAttribute('aria-current'), 'page');
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `no horizontal scroll at ${width} ${variant}`);
      if (process.argv[3] && amounts) {
        await mkdir(resolve(process.argv[3]), { recursive: true });
        await page.screenshot({ path: join(resolve(process.argv[3]), `assortment-${variant.includes('idle') ? 'idle' : 'abc'}-${width}.png`), fullPage: true });
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  }
  console.log('PASS assortment UI: ABC classes and the stock that does not sell, with and without purchase prices, no horizontal scroll on a phone');
} finally {
  await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true });
}
