// The shipment card opened from the list in a panel on the right (owner decision of 05.12.2026): the left edge of the
// list stays in view on a wide screen, the panel takes the width on a phone; tabs stay in the panel as one entry in
// history; Esc, the button and a click on the list close it back to the list, after an action to the list with its
// filters; «Открыть полностью» loads the full page of the same address. Real component, synthetic card, Chromium.
// Next's own routing of the panel (src/app/shipments/@panel) is covered by tests/shipments/side-panel.test.ts.
// Usage: node scripts/test-shipment-side-panel-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-side-panel-ui-'));
const id = 'eb300000-0000-4000-8000-000000000001';
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/shipment-side-panel.browser.tsx'), output: { path: output, filename: 'app.js' },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) })],
    resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { '@': join(root, 'src'), 'next/navigation$': join(root, 'tests/ui/next-navigation-panel.mock.ts') } },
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
    else { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(`<!doctype html><html lang="ru" data-theme="light"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${fonts}${css}</style><div id="root"></div><script src="/app.js"></script></html>`); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  const calls = page => page.evaluate(() => window.calls);
  const last = async page => (await calls(page)).at(-1);
  for (const [width, height, panelLeft] of [[1440, 900, 488], [1024, 768, 264], [800, 900, 56], [390, 844, 0]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    const open = async () => {
      await page.goto(`${url}/shipments?status=in_transit`);
      await page.getByRole('button', { name: /IMP-2026-0041/ }).click();
      await page.getByRole('dialog', { name: 'Карточка поставки' }).waitFor();
      await page.waitForTimeout(300); // the panel slides in
    };
    await open();
    const dialog = page.getByRole('dialog', { name: 'Карточка поставки' });
    if (process.argv[3]) { await mkdir(resolve(process.argv[3]), { recursive: true }); await page.screenshot({ path: join(resolve(process.argv[3]), `side-panel-${width}.png`) }); }
    assert.equal(new URL(page.url()).pathname, `/shipments/${id}`, 'the address is the card\'s');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'dialog', 'focus moves into the panel');
    assert.equal(await page.evaluate(() => document.documentElement.style.overflow), 'hidden', 'the list does not scroll under the panel');
    assert.equal(await page.locator('.shipments-page').getAttribute('inert'), '', 'the list is out of reach of the keyboard');
    const box = await dialog.boundingBox();
    assert.ok(Math.abs(box.x - panelLeft) <= 1 && Math.abs(box.x + box.width - width) <= 1, `${width}px: the panel from ${panelLeft}px to the right edge, got ${box.x}..${box.x + box.width}`);
    if (panelLeft > 300) assert.ok((await page.locator('.shipment-row').first().boundingBox()).x < box.x - 60, 'the left edge of the list stays in view');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal scroll');
    const full = page.getByRole('link', { name: 'Открыть полностью' }), close = page.getByRole('button', { name: 'Закрыть' });
    for (const control of [full, close]) {
      assert.ok(await control.isVisible(), 'the panel\'s buttons are visible');
      assert.ok((await control.boundingBox()).height >= 44, 'large enough for a thumb');
    }
    assert.equal(await full.getAttribute('href'), `/shipments/${id}`);
    assert.equal(await full.getAttribute('data-full-page'), 'true', 'a plain link: the browser loads the full page');
    // The key figures of the card stick under the panel's buttons when the panel scrolls.
    await dialog.evaluate(panel => { panel.scrollTop = panel.scrollHeight; });
    const figures = page.getByLabel('Ключевые цифры поставки');
    if (await figures.evaluate(element => getComputedStyle(element).position) === 'sticky') { // on a computer
      const bar = await page.locator('.side-panel-bar').boundingBox(), keys = await figures.boundingBox();
      assert.ok(bar.y === 0 && Math.abs(keys.y - (bar.y + bar.height)) <= 1, `the key figures under the buttons: bar ${bar.y}+${bar.height}, figures at ${keys.y}`);
    }
    await dialog.evaluate(panel => { panel.scrollTop = 0; });

    // A tab of the same card replaces the panel's entry; the button then opens that tab in full.
    await dialog.getByRole('link', { name: 'Товары' }).click();
    assert.equal(await last(page), `replace /shipments/${id}?tab=items noscroll`);
    assert.equal(await full.getAttribute('href'), `/shipments/${id}?tab=items`);
    assert.ok((await page.evaluate(() => document.cookie)).includes(`nexus-shipment-panel=${id}`), 'the move is marked as the panel\'s own');
    // «Открыть полностью» clears the mark, so that a tab of the full page cannot open the panel again.
    await full.evaluate(link => link.addEventListener('click', event => event.preventDefault(), { once: true }));
    await full.click();
    assert.equal((await page.evaluate(() => document.cookie)).includes('nexus-shipment-panel='), false, 'the mark is cleared on the way to the full page');
    // The tab already open again: no move (from inside the panel it would empty the list under it).
    const count = (await calls(page)).length;
    await dialog.getByRole('link', { name: 'Товары' }).click();
    assert.equal((await calls(page)).length, count, 'no router call for the address already shown');
    // Esc in a field keeps the panel; elsewhere it closes back to the list, still one entry in history.
    await dialog.getByLabel('Комментарий').press('Escape');
    assert.equal(await last(page), `replace /shipments/${id}?tab=items noscroll`, 'Esc in a field does not close');
    await dialog.getByRole('heading', { name: 'Блок 1' }).click();
    await page.keyboard.press('Escape');
    assert.equal(await last(page), 'back', 'one entry in history: back to the list');
    await close.click();
    assert.equal(await last(page), 'back');
    // Other pages go through the router; an anchor on the card stays with the browser (and adds an entry).
    await dialog.getByRole('link', { name: 'Сверка поставки' }).click();
    assert.equal(await last(page), `push /shipments/${id}/reconcile`);
    await dialog.getByRole('link', { name: 'К этапам' }).click();
    assert.equal(await last(page), `push /shipments/${id}/reconcile`, 'no router call for an anchor');
    assert.equal(new URL(page.url()).hash, '#stages');
    await close.click();
    assert.equal(await last(page), 'push /shipments?status=in_transit noscroll', 'more than one entry: the list again, with its filters');

    // After an action's redirect the panel is more than one entry as well.
    await open();
    await page.evaluate(card => window.go(`/shipments/${card}?tab=items&success=${encodeURIComponent('Сохранено')}`), id);
    await page.getByRole('button', { name: 'Закрыть' }).click();
    assert.equal(await last(page), 'push /shipments?status=in_transit noscroll');

    // A click on the list beside the panel closes it.
    if (panelLeft > 0) {
      await open();
      const before = (await calls(page)).length;
      await page.mouse.click(Math.max(10, panelLeft / 2), height / 2);
      assert.deepEqual((await calls(page)).slice(before), ['back']);
    }
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}px: panel from ${panelLeft}px, focus and inert list, tabs replace, Esc/button/list close, list with filters after an action`);
    await page.close();
  }
} finally {
  await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true });
}
