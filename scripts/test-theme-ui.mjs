// The palette of 30.11.2026 in a browser: the main screens (side menu, dashboard, the batch card with its folding blocks,
// batches of a shipment, regrade of a batch, replenishment, the phone warehouse) in the light and the dark theme. Every
// visible text is measured against the background it is painted on: 4.5:1, or 3:1 for large text (WCAG AA). The one
// exception is the brand green of buttons in the light theme (owner decision of 25.11.2026, about 3.5:1), counted and
// reported, never below 3:1.
// The switch is pressed for real: the page repaints, the choice is saved in the cookie, "as in the system" follows the
// device. Real components and synthetic data; external requests are blocked.
// Usage: node scripts/test-theme-ui.mjs [playwright module] [screenshot folder]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const { chromium, devices } = require(process.argv[2] || 'playwright');
const { webpack } = require('next/dist/compiled/webpack/webpack');
const output = await mkdtemp(join(tmpdir(), 'nexus-theme-ui-'));
const shots = process.argv[3] ? resolve(process.argv[3]) : null;
const link = { 'next/link$': join(root, 'tests/ui/next-link.mock.tsx') };
const navigation = { 'next/navigation$': join(root, 'tests/ui/next-navigation.mock.ts') };
const sidebar = () => new webpack.NormalModuleReplacementPlugin(/^(@\/app\/login\/actions|@\/lib\/auth\/access|\.\/notifications-badge)$/, join(root, 'tests/ui/sidebar-dependencies.tsx'));
// Each fixture is bundled as its own test bundles it.
const fixtures = {
  gallery: { entry: 'tests/ui/theme.browser.tsx', alias: { ...link }, plugins: [sidebar()] },
  dashboard: { entry: 'tests/ui/executive-dashboard.browser.tsx', alias: { ...link } },
  mobile: { entry: 'tests/ui/mobile-operations.browser.tsx', alias: { ...link, ...navigation } },
  scan: { entry: 'tests/ui/mobile-scan.browser.tsx', alias: { ...navigation } },
  replenishment: { entry: 'tests/ui/replenishment.browser.tsx', alias: {} },
  folds: { entry: 'tests/ui/folds.browser.tsx', alias: { ...link }, plugins: [sidebar(), new webpack.NormalModuleReplacementPlugin(/^@\/app\/shipments\/actions$/, join(root, 'tests/ui/shipment-actions.mock.ts'))] },
  dates: { entry: 'tests/ui/date-fields.browser.tsx', alias: { ...link } },
};
const phone = (() => { const options = { ...devices['Pixel 7'] }; delete options.defaultBrowserType; return options; })();
const desktop = { viewport: { width: 1440, height: 1000 } };
// [name, fixture, query, context, screenshot]
const screens = [
  ['menu-and-statuses', 'gallery', 'view=desktop', desktop, true],
  ['phone-layout', 'gallery', 'view=phone', phone, false],
  ['sign-in', 'gallery', 'view=sign-in', desktop, true],
  ['dashboard', 'dashboard', '', desktop, true],
  ['batch-card', 'folds', 'view=batch&open=all', desktop, true],
  ['batch-card-phone', 'folds', 'view=batch&open=all', phone, false],
  ['positions', 'folds', 'view=positions&open=all', desktop, true],
  ['trucks', 'folds', 'view=trucks&open=all', desktop, true],
  ['trucks-phone', 'folds', 'view=trucks&open=all', phone, false],
  ['date-fields', 'dates', '', desktop, false],
  ['date-fields-phone', 'dates', '', phone, false],
  ['shipment-batches', 'mobile', 'view=shipment-batches', desktop, true],
  ['batch-regrade', 'mobile', 'view=batch-regrade', desktop, false],
  ['replenishment', 'replenishment', '', desktop, false],
  ['pick', 'mobile', 'view=pick', phone, true],
  ['pick-foreign', 'mobile', 'view=pick-foreign', phone, false],
  ['receive', 'mobile', 'view=receive', phone, false],
  ['count', 'mobile', 'view=count', phone, false],
  ['scan-product', 'scan', 'view=product', phone, false],
];
let browser, server;
try {
  const bundles = {};
  for (const [name, fixture] of Object.entries(fixtures)) {
    await new Promise((done, fail) => webpack({ mode: 'development', devtool: false, entry: join(root, fixture.entry), output: { path: output, filename: `${name}.js` },
      plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) }), ...(fixture.plugins ?? [])],
      resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { '@': join(root, 'src'), ...fixture.alias } },
      module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: join(root, 'scripts/test-tsx-loader.mjs') }] },
    }, (error, stats) => error || stats.hasErrors() ? fail(error || Error(stats.toString({ all: false, errors: true }))) : done()));
    bundles[`/${name}.js`] = await readFile(join(output, `${name}.js`));
  }
  const css = (await readFile(join(root, 'src/app/globals.css'), 'utf8')).replace(/@import[^;]+;/g, '');
  const assets = new Map();
  for (const [urlPath, file, contentType] of [
    ['/fonts/body.ttf', 'src/app/fonts/GolosText-Variable.ttf', 'font/ttf'], ['/fonts/display.ttf', 'src/app/fonts/Jost-Variable.ttf', 'font/ttf'],
    ['/brand/arseo-lion-red.png', 'public/brand/arseo-lion-red.png', 'image/png'], ['/brand/nexus.png', 'public/brand/nexus.png', 'image/png'],
    ['/brand/arseo-lion-white.png', 'public/brand/arseo-lion-white.png', 'image/png'],
  ]) assets.set(urlPath, { data: await readFile(join(root, file)), contentType });
  const fonts = '@font-face{font-family:FixtureBody;src:url(/fonts/body.ttf);font-weight:400 700}@font-face{font-family:FixtureDisplay;src:url(/fonts/display.ttf);font-weight:500 700}:root{--font-body:FixtureBody;--font-display:FixtureDisplay}';
  server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const requested = new URL(request.url, 'http://localhost');
    const asset = assets.get(requested.pathname === '/_next/image' ? requested.searchParams.get('url') : requested.pathname);
    if (asset) { response.setHeader('Content-Type', asset.contentType); response.end(asset.data); return; }
    if (bundles[requested.pathname]) { response.setHeader('Content-Type', 'text/javascript'); response.end(bundles[requested.pathname]); return; }
    // The page arrives in the theme of its cookie, as src/app/layout.tsx renders it.
    const theme = /(?:^|;\s*)nexus-theme=(light|dark|system)/.exec(request.headers.cookie ?? '')?.[1] ?? 'light';
    const fixture = requested.searchParams.get('fixture') ?? 'gallery';
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><html lang="ru" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${fonts}${css}</style><div id="root"></div><script src="/${fixture}.js"></script></html>`);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  // Russian dates (01.12.2026), as the browsers of the office show them.
  browser = await chromium.launch({ headless: true, args: ['--lang=ru-RU'], env: { ...process.env, LANG: 'ru_RU.UTF-8', LANGUAGE: 'ru' } });
  if (shots) await mkdir(shots, { recursive: true });

  // Every element with its own visible text, and every filled field: its colour over the backgrounds under it.
  const measure = () => {
    const parse = value => { const m = /rgba?\(([^)]+)\)/.exec(value); if (!m) return null; const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; };
    const over = (top, bottom) => [0, 1, 2].map(i => top[i] * top[3] + bottom[i] * (1 - top[3])).concat(1);
    const lum = c => 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2]);
    const ch = v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const backdrop = element => {
      const layers = [];
      for (let node = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.backgroundImage !== 'none') return null;
        const colour = parse(style.backgroundColor);
        if (colour && colour[3] > 0) { layers.push(colour); if (colour[3] >= 1) break; }
      }
      return layers.reverse().reduce((bottom, top) => over(top, bottom), [255, 255, 255, 1]);
    };
    const results = []; let skipped = 0;
    for (const element of document.body.querySelectorAll('*')) {
      if (['SCRIPT', 'STYLE', 'OPTION', 'svg', 'path'].includes(element.tagName)) continue;
      const field = element.matches('input:not([type=checkbox],[type=radio],[type=hidden],[type=file]),textarea,select');
      const own = [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
      if (!own && !(field && element.value)) continue;
      if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || !element.getClientRects().length) continue;
      if (element.closest('[aria-hidden="true"],:disabled,[aria-disabled="true"]')) continue;
      const style = getComputedStyle(element);
      let colour = parse(style.color);
      let opacity = 1; for (let node = element; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
      const background = backdrop(element);
      if (!colour || !background) { skipped++; continue; }
      colour = over([colour[0], colour[1], colour[2], colour[3] * opacity], background);
      const size = parseFloat(style.fontSize), weight = Number(style.fontWeight);
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const text = (field ? element.value : element.textContent).trim().replace(/\s+/g, ' ').slice(0, 50);
      results.push({ text, where: `${element.tagName.toLowerCase()}.${[...element.classList].join('.')}`, ratio: Math.round(ratio(colour, background) * 100) / 100,
        need: large ? 3 : 4.5, colour: colour.slice(0, 3).map(Math.round), background: background.slice(0, 3).map(Math.round) });
    }
    return { results, skipped };
  };
  const brandGreen = (item, theme) => theme === 'light' && item.colour.join() === '255,255,255' && item.background.join() === '0,155,119';

  const summary = [], problems = [];
  for (const theme of ['light', 'dark']) {
    for (const [name, fixture, query, options, screenshot] of screens) {
      const context = await browser.newContext({ ...options, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
      await context.addCookies([{ name: 'nexus-theme', value: theme, url }]);
      const page = await context.newPage();
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
      await page.goto(`${url}/?fixture=${fixture}${query ? `&${query}` : ''}`);
      await page.locator('h1').first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() => [...document.images].every(image => image.complete));
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
      const { results, skipped } = await page.evaluate(measure);
      const failures = results.filter(item => item.ratio < item.need && !(brandGreen(item, theme) && item.ratio >= 3));
      const exceptions = results.filter(item => item.ratio < item.need && brandGreen(item, theme));
      assert.ok(results.length > 10, `${name}: too little text measured (${results.length})`);
      for (const item of failures) problems.push(`${theme} ${name}: ${item.where} «${item.text}» ${item.ratio} < ${item.need} (rgb ${item.colour} on rgb ${item.background})`);
      assert.deepEqual(errors, [], `${theme} ${name}: page errors`);
      const width = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
      if (options === phone) assert.ok(width[0] <= width[1], `${theme} ${name}: no horizontal scroll on a phone (${width})`);
      const lowest = results.reduce((low, item) => item.ratio < low.ratio && !brandGreen(item, theme) ? item : low, { ratio: Infinity });
      summary.push(`${theme.padEnd(5)} ${name.padEnd(18)} texts ${String(results.length).padStart(4)}  lowest ${lowest.ratio.toFixed(2)} (${lowest.where})  brand green ${exceptions.length}  not measured ${skipped}`);
      if (shots && screenshot) await page.screenshot({ path: join(shots, `theme-${theme}-${name}.png`), fullPage: options !== desktop || name !== 'menu-and-statuses' });
      await context.close();
    }
  }

  console.log(summary.join('\n'));
  assert.deepEqual(problems, [], 'text below the contrast norm');

  // The switch, pressed for real: in the side menu and on the phone.
  for (const [view, options] of [['desktop', desktop], ['phone', phone]]) {
    const context = await browser.newContext({ ...options });
    const page = await context.newPage();
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    await page.goto(`${url}/?fixture=gallery&view=${view}`); await page.locator('h1').first().waitFor();
    if (view === 'phone') await page.getByRole('group', { name: 'Тема оформления' }).scrollIntoViewIfNeeded();
    const group = page.getByRole('group', { name: 'Тема оформления' });
    const pressed = () => group.locator('button[aria-pressed="true"]').allInnerTexts();
    const paper = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const cookie = async () => (await context.cookies()).find(item => item.name === 'nexus-theme');
    assert.deepEqual(await pressed(), ['Светлая'], `${view}: without a choice the theme is light`);
    assert.equal(await paper(), 'rgb(243, 244, 243)');
    assert.equal(await cookie(), undefined, 'nothing is saved before a choice');
    await group.getByRole('button', { name: 'Тёмная' }).click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    assert.deepEqual(await pressed(), ['Тёмная']);
    assert.equal(await paper(), 'rgb(17, 20, 23)', `${view}: the page repaints at once`);
    const saved = await cookie();
    assert.equal(saved?.value, 'dark'); assert.equal(saved?.path, '/'); assert.equal(saved?.sameSite, 'Lax');
    assert.ok(saved.expires * 1000 - Date.now() > 360 * 24 * 3600 * 1000, 'the choice is kept for a year');
    await page.emulateMedia({ media: 'print' });
    assert.equal(await paper(), 'rgb(243, 244, 243)', `${view}: a printed page is light whatever the screen theme`);
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).color), 'rgb(21, 24, 27)');
    await page.emulateMedia({ media: 'screen' });
    await page.reload(); await page.locator('h1').first().waitFor();
    assert.deepEqual(await pressed(), ['Тёмная'], `${view}: the choice survives a reload`);
    assert.equal(await paper(), 'rgb(17, 20, 23)');
    await page.emulateMedia({ colorScheme: 'light' });
    await group.getByRole('button', { name: 'Как в системе' }).click();
    assert.equal(await paper(), 'rgb(243, 244, 243)', `${view}: "as in the system" follows a light device`);
    await page.emulateMedia({ colorScheme: 'dark' });
    assert.equal(await paper(), 'rgb(17, 20, 23)', `${view}: and a dark one, without a reload`);
    assert.equal((await cookie())?.value, 'system');
    await group.getByRole('button', { name: 'Светлая' }).click();
    assert.equal(await paper(), 'rgb(243, 244, 243)', `${view}: a light choice wins over a dark device`);
    await group.getByRole('button', { name: 'Тёмная' }).focus();
    await page.keyboard.press('Enter');
    assert.deepEqual(await pressed(), ['Тёмная'], `${view}: the switch works from the keyboard`);
    await context.close();
  }
  console.log('Theme UI passed: light and dark on', screens.length, 'screens, switch on desktop and phone');
} finally {
  await browser?.close();
  server?.close();
  await rm(output, { recursive: true, force: true });
}
