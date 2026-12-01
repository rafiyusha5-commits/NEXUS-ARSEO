// Date fields (owner decision of 01.12.2026): every kind of form with a date field, on a computer and a phone, in the
// light and the dark theme. Each date field has a frame, the height of the other fields of its form, its caption above
// it (never glued to its left) and room for the whole date; a button in the same row stands level with the fields.
// The period of a report: the quick periods are links that keep the other parameters, the current one is marked.
// Every file of the application with a date field must be covered by a kind of tests/ui/date-fields.browser.tsx.
// Usage: node scripts/test-date-fields-ui.mjs [playwright module] [screenshot folder]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, mkdir, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const { chromium } = require(process.argv[2] || 'playwright');
const { webpack } = require('next/dist/compiled/webpack/webpack');
const output = await mkdtemp(join(tmpdir(), 'nexus-date-fields-ui-'));
const shots = process.argv[3] ? resolve(process.argv[3]) : null;

// The files with a date field.
async function* files(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path); else if (path.endsWith('.tsx')) yield path;
  }
}
const withDates = new Set();
for await (const path of files(join(root, 'src'))) {
  if (/type="(date|datetime-local|month|time)"/.test(await readFile(path, 'utf8'))) withDates.add(relative(root, path));
}

let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false, entry: join(root, 'tests/ui/date-fields.browser.tsx'), output: { path: output, filename: 'app.js' },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) })],
    resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { '@': join(root, 'src'), 'next/link$': join(root, 'tests/ui/next-link.mock.tsx') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: join(root, 'scripts/test-tsx-loader.mjs') }] },
  }, (error, stats) => error || stats.hasErrors() ? fail(error || Error(stats.toString({ all: false, errors: true }))) : done()));
  const js = await readFile(join(output, 'app.js'));
  const css = (await readFile(join(root, 'src/app/globals.css'), 'utf8')).replace(/@import[^;]+;/g, '');
  const fontBody = await readFile(join(root, 'src/app/fonts/GolosText-Variable.ttf'));
  const fontDisplay = await readFile(join(root, 'src/app/fonts/Jost-Variable.ttf'));
  const fonts = '@font-face{font-family:FixtureBody;src:url(/body.ttf);font-weight:400 700}@font-face{font-family:FixtureDisplay;src:url(/display.ttf);font-weight:500 700}:root{--font-body:FixtureBody;--font-display:FixtureDisplay}';
  server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/body.ttf' || path === '/display.ttf') { response.setHeader('Content-Type', 'font/ttf'); response.end(path === '/body.ttf' ? fontBody : fontDisplay); return; }
    if (path === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(js); return; }
    const theme = new URL(request.url, 'http://localhost').searchParams.get('theme') ?? 'light';
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><html lang="ru" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${fonts}${css}</style><div id="root"></div><script src="/app.js"></script></html>`);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  // Russian dates (01.12.2026), as the browsers of the office show them.
  browser = await chromium.launch({ headless: true, args: ['--lang=ru-RU'], env: { ...process.env, LANG: 'ru_RU.UTF-8', LANGUAGE: 'ru' } });
  if (shots) await mkdir(shots, { recursive: true });

  const measure = () => [...document.querySelectorAll('input:is([type=date],[type=datetime-local],[type=month],[type=time])')].map(input => {
    const kind = input.closest('[data-kind]').dataset.kind;
    const box = input.getBoundingClientRect();
    const style = getComputedStyle(input);
    // The frame is the field's own, or that of the period field it sits in.
    const framed = input.closest('.period-range') ?? input;
    const frame = getComputedStyle(framed);
    const label = input.closest('label');
    let caption = null;
    if (label) {
      const range = document.createRange();
      const text = [...label.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
      if (text) { range.selectNode(text); const r = range.getBoundingClientRect(); caption = { bottom: r.bottom, right: r.right, text: text.textContent.trim() }; }
    }
    const form = input.closest('form, .receiving-item-grid, [data-kind]');
    const peers = [...form.querySelectorAll('input:not([type=hidden],[type=checkbox],[type=radio]), select')].filter(peer => peer !== input && peer.closest('.period-range') === input.closest('.period-range'))
      .map(peer => peer.getBoundingClientRect()).filter(peer => Math.abs(peer.top - box.top) < 2).map(peer => Math.round(peer.height));
    const buttons = [...form.querySelectorAll('button')].map(button => button.getBoundingClientRect())
      .filter(button => button.top < box.bottom && button.bottom > box.top).map(button => Math.round(button.bottom - (input.closest('.period-range') ?? input).getBoundingClientRect().bottom));
    // Inside the period field the frame holds the caption and both dates (two rows on a phone): the field's own height counts.
    return { kind, name: input.name, height: Math.round(box.height), width: Math.round(box.width), top: box.top,
      border: frame.borderTopStyle === 'solid' ? parseFloat(frame.borderTopWidth) : 0, radius: parseFloat(frame.borderTopLeftRadius),
      caption, tabular: style.fontVariantNumeric.includes('tabular-nums'), peers, buttons, labelled: Boolean(caption || input.getAttribute('aria-label')),
      overflow: input.scrollWidth - input.clientWidth };
  });

  const problems = [];
  for (const [viewport, label] of [[{ width: 1280, height: 900 }, 'computer'], [{ width: 390, height: 844 }, 'phone']]) {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1), locale: 'ru-RU' });
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
      await page.goto(`${url}/?theme=${theme}`); await page.locator('h1').waitFor(); await page.evaluate(() => document.fonts.ready);
      const fields = await page.evaluate(measure);
      assert.ok(fields.length >= 25, `${label}: date fields measured (${fields.length})`);
      for (const field of fields) {
        const where = `${theme} ${label} «${field.kind}» ${field.name}`;
        if (field.border < 1) problems.push(`${where}: no frame`);
        if (field.radius < 6) problems.push(`${where}: square corners (${field.radius})`);
        if (field.height < 36 || field.height > 52) problems.push(`${where}: height ${field.height}`);
        if (field.width < 120) problems.push(`${where}: too narrow for a date (${field.width})`);
        if (field.overflow > 1) problems.push(`${where}: the date does not fit (${field.overflow}px)`);
        if (!field.tabular) problems.push(`${where}: digits of unequal width`);
        if (!field.labelled) problems.push(`${where}: no caption`);
        if (field.caption && field.caption.bottom > field.top + 1) problems.push(`${where}: caption «${field.caption.text}» not above the field`);
        for (const peer of field.peers) if (Math.abs(peer - field.height) > 2) problems.push(`${where}: height ${field.height}, the field beside it ${peer}`);
        for (const offset of field.buttons) if (Math.abs(offset) > 2) problems.push(`${where}: the button beside it is ${offset}px off its bottom`);
      }
      assert.deepEqual(errors, []);
      if (label === 'phone' && await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) {
        const wide = await page.evaluate(() => [...document.querySelectorAll('[data-kind] *')].filter(node => node.getBoundingClientRect().right > innerWidth + 1)
          .map(node => `${node.closest('[data-kind]').dataset.kind}: ${node.tagName.toLowerCase()}.${[...node.classList].join('.')}`).slice(0, 5));
        problems.push(`${theme} phone: horizontal scroll (${wide.join('; ')})`);
      }
      if (shots) await page.screenshot({ path: join(shots, `date-fields-${theme}-${label}.png`), fullPage: true });
      if (shots) await page.locator('[data-kind="Отчёт за период (вариант B)"]').screenshot({ path: join(shots, `date-fields-period-${theme}-${label}.png`) });
      if (theme === 'light' && label === 'computer') {
        // The period of a report: quick periods keep the tab and the grouping; the current one is marked; own period is a form.
        const presets = page.getByRole('navigation', { name: 'Быстрый выбор периода' }).getByRole('link');
        assert.deepEqual(await presets.allInnerTexts(), ['Этот месяц', 'Прошлый месяц', 'Квартал', 'С начала года']);
        assert.equal(await presets.nth(1).getAttribute('aria-current'), 'page', '01.11–30.11 is last month on 01.12');
        assert.equal(await presets.nth(1).getAttribute('href'), '/analytics/losses?view=period&group=reason&from=2026-11-01&to=2026-11-30');
        assert.equal(await presets.nth(0).getAttribute('href'), '/analytics/losses?view=period&group=reason&from=2026-12-01&to=2026-12-01');
        const own = page.getByRole('group', { name: 'Свой период' });
        assert.equal(await own.getByLabel('Свой период: с').inputValue(), '2026-11-01');
        assert.equal(await own.getByLabel('Свой период: по').inputValue(), '2026-11-30');
        assert.deepEqual(await page.locator('.period-own input[type=hidden]').evaluateAll(nodes => nodes.map(node => `${node.name}=${node.value}`)), ['view=period', 'group=reason']);
      }
      await page.close();
    }
  }
  assert.deepEqual(problems, [], 'date fields');

  // Every file with a date field is covered by a kind of the gallery.
  const covered = new Set((await readFile(join(root, 'tests/ui/date-fields.browser.tsx'), 'utf8')).match(/src\/[\w/[\].-]+\.tsx/g));
  assert.deepEqual([...withDates].filter(path => !covered.has(path)).sort(), [], 'files with a date field missing from tests/ui/date-fields.browser.tsx');
  console.log(`PASS date fields UI: ${withDates.size} files, every kind framed, captions above, one height per form, computer and phone, light and dark`);
} finally {
  await browser?.close();
  server?.close();
  await rm(output, { recursive: true, force: true });
}
