// The assistant on every page (owner decision of 05.12.2026): a button and Ctrl + / open the panel on the right over the
// page, which stays usable beside it; the panel says which page it knows, sends the page with the question, keeps the
// conversation while closed, closes with Esc and the button; it is not shown to an employee the assistant does not
// accept, nor on the sign-in page. Real component, synthetic server answers, Chromium on a computer and a phone.
// Usage: node scripts/test-assistant-dock-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-assistant-dock-ui-'));
const id = 'eb300000-0000-4000-8000-000000000001';
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/assistant-dock.browser.tsx'), output: { path: output, filename: 'app.js' },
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
  const answer = { facts: [{ subject: 'Поставка IMP-2026-0041', values: [{ field: 'status', label: 'Статус', value: 'В пути' }], source: { tool: 'search_system', row: 0 }, link: { href: `/shipments/${id}`, label: 'IMP-2026-0041' } }],
    commentary: [{ kind: 'explanation', text: 'Документы: инвойс и CMR получены.' }], rejected: [], limitations: [], toolsUsed: ['search_system'] };

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    const errors = [], questions = []; let available = true;
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', async route => {
      const request = route.request();
      if (!request.url().startsWith(url)) return route.abort();
      if (request.url().endsWith('/api/assistant/status')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(available ? { available: true, used: 3, limit: 50, operationsEnabled: false } : { available: false }) });
      if (request.url().endsWith('/api/assistant')) {
        questions.push(request.postDataJSON());
        return route.fulfill({ contentType: 'application/x-ndjson', body: `${JSON.stringify({ type: 'stage', label: 'Разбираю вопрос' })}\n${JSON.stringify({ type: 'result', answer, requestsUsed: 4, requestLimit: 50 })}\n` });
      }
      return route.continue();
    });

    await page.goto(`${url}/shipments/${id}?tab=documents`);
    const launcher = page.getByRole('button', { name: /Ассистент/ });
    await launcher.waitFor();
    const box = await launcher.boundingBox();
    assert.ok(box.x + box.width <= width - 15 && box.y + box.height <= height - 15 && box.height >= 44, `${width}px: the button sits at the bottom right, large enough`);
    assert.equal(await page.locator('#assistant-dock').isVisible(), false, 'closed until asked');

    // At the end of a page the button does not lie on the last button of a form, reached by scrolling or by the keyboard.
    const last = page.getByRole('button', { name: 'Последняя кнопка' });
    await page.emulateMedia({ reducedMotion: 'reduce' }); // the page moves at once, not smoothly
    for (const reach of ['scroll', 'focus']) {
      await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
      if (reach === 'scroll') await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
      else await last.focus();
      const under = await last.boundingBox(), over = await launcher.boundingBox();
      assert.ok(under.y >= 0 && under.y + under.height <= over.y, `${width}px, ${reach}: the last button of the page is above the assistant button`);
    }
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await page.emulateMedia({ reducedMotion: null });

    // Ctrl + / opens the panel with the question field ready; the panel says which page it knows.
    await page.keyboard.press('Control+Slash');
    const dock = page.getByRole('complementary', { name: 'Ассистент' });
    await dock.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('name')), 'question', 'the question field takes the focus');
    assert.match(await dock.innerText(), /Сейчас: Карточка поставки/);
    if (width > 600) assert.match(await dock.innerText(), /3 из 50 сегодня/); // on a phone Nexus hides the counter (.page-count)
    const panel = await dock.boundingBox();
    if (width > 600) {
      assert.ok(Math.abs(panel.x + panel.width - width) <= 1 && panel.width <= 461, 'a panel on the right');
      await page.getByRole('button', { name: 'Кнопка страницы 1' }).click(); // the page beside the panel stays usable
    } else assert.ok(panel.x <= 1 && panel.width >= width - 1, 'the whole width on a phone');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal scroll');
    assert.equal(await page.evaluate(() => { const panel = document.querySelector('.assistant-panel-dock'); return panel.scrollWidth <= panel.clientWidth; }), true, 'nothing wider than the panel');

    // Enter sends the question with the page; the answer appears in the panel.
    await dock.getByLabel('Вопрос').fill('Что с документами?');
    await dock.getByLabel('Вопрос').press('Enter');
    await dock.getByText('Документы: инвойс и CMR получены.').waitFor();
    assert.equal(questions.length, 1);
    assert.equal(questions[0].question, 'Что с документами?');
    assert.equal(questions[0].page, `/shipments/${id}?tab=documents`, 'the question carries the page');
    assert.match(questions[0].conversationId, /^[0-9a-f-]{36}$/);
    if (width > 600) assert.match(await dock.innerText(), /4 из 50 сегодня/);
    assert.equal(await page.evaluate(() => { const panel = document.querySelector('.assistant-panel-dock'); return panel.scrollWidth <= panel.clientWidth; }), true, 'the answer fits the panel');
    if (process.argv[3]) { await mkdir(resolve(process.argv[3]), { recursive: true }); await page.screenshot({ path: join(resolve(process.argv[3]), `assistant-dock-${width}.png`) }); }

    // Shift+Enter is a new line, not a question.
    await dock.getByLabel('Вопрос').fill('Первая строка');
    await dock.getByLabel('Вопрос').press('Shift+Enter');
    assert.equal(questions.length, 1, 'Shift+Enter sends nothing');

    // Esc closes and gives the focus back to the button; the conversation stays for the next opening.
    await dock.getByLabel('Вопрос').press('Escape');
    await dock.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => document.activeElement?.className), 'assistant-launcher');
    await launcher.click();
    await dock.getByText('Документы: инвойс и CMR получены.').waitFor();
    assert.equal(await dock.getByLabel('Вопрос').inputValue(), 'Первая строка\n', 'the unsent question stays');
    await dock.getByRole('button', { name: 'Закрыть' }).click();
    await dock.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+Slash'); await dock.waitFor();
    await page.keyboard.press('Control+Slash'); await dock.waitFor({ state: 'hidden' });

    // The same question from a page without a record says so; no panel for an employee the assistant does not accept,
    // nor on the sign-in page.
    await page.goto(`${url}/dashboard`);
    await launcher.click();
    assert.match(await dock.innerText(), /Сейчас: Дашборд руководителя/);
    available = false;
    await page.goto(`${url}/dashboard`);
    await page.waitForTimeout(400);
    assert.equal(await launcher.count(), 0, 'not shown to an employee the assistant does not accept');
    available = true;
    await page.goto(`${url}/login`);
    await page.waitForTimeout(400);
    assert.equal(await launcher.count(), 0, 'not on the sign-in page');
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}px: button, Ctrl + /, page label, question with the page, Enter/Shift+Enter, Esc and focus, kept conversation, hidden when not accepted`);
    await page.close();
  }
} finally {
  await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true });
}
