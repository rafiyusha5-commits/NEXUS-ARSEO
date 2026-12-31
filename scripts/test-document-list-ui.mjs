// «Документы» as a list of things to do (owner decision of 22.12.2026): what to do on top and one button per line, the
// rest folded and found by search, the two menus, a document over the list by its address, ✎ per value, Esc closes one
// thing at a time, the form of a document says which document it is. Real components, synthetic documents, Chromium.
// Usage: node scripts/test-document-list-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-document-list-ui-'));
const tab = '/shipments/eb300000-0000-4000-8000-000000000001?tab=documents';
const refusal = 'Этот файл уже зарегистрирован в Nexus как документ «Сертификат соответствия № 17-26 от 01.02.2026»: откройте его в журнале документов';
const invoice = 'eb300000-0000-4000-8000-000000000102';
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/document-list.browser.tsx'), output: { path: output, filename: 'app.js' },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) })],
    resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { '@': join(root, 'src'), 'next/link$': join(root, 'tests/ui/next-link.mock.tsx'), 'next/navigation$': join(root, 'tests/ui/next-navigation-panel.mock.ts') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: join(root, 'scripts/test-tsx-loader.mjs') }] },
  }, (error, stats) => error || stats.hasErrors() ? fail(error || Error(stats.toString({ all: false, errors: true }))) : done()));
  const js = await readFile(join(output, 'app.js'));
  const css = (await readFile(join(root, 'src/app/globals.css'), 'utf8')).replace(/@import[^;]+;/g, '');
  const font = await readFile(join(root, 'src/app/fonts/GolosText-Variable.ttf'));
  const fonts = '@font-face{font-family:FixtureBody;src:url(/font.ttf);font-weight:400 700}:root{--font-body:FixtureBody;--font-display:FixtureBody}*{box-sizing:border-box}body{font-family:FixtureBody,sans-serif;margin:0}';
  const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="560"><rect width="420" height="560" fill="#fff"/><text x="36" y="64" font-size="26">INVOICE PI-2041</text><text x="36" y="110" font-size="16">Gross weight 12 480 kg</text></svg>';
  server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const theme = /theme=dark/.test(request.headers.cookie ?? '') ? 'dark' : 'light';
    if (request.url === '/font.ttf') { response.setHeader('Content-Type', 'font/ttf'); response.end(font); }
    else if (request.url === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(js); }
    else if (request.url === '/api/documents/upload') { request.resume(); request.on('end', () => { response.statusCode = 422; response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ ok: false, error: refusal })); }); }
    else if (/^\/documents\/[^/]+\/view/.test(request.url)) { response.setHeader('Content-Type', 'image/svg+xml'); response.end(picture); }
    else { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(`<!doctype html><html lang="ru" data-theme="${theme}"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${fonts}${css}</style><body><div id="root"></div><script src="/app.js"></script></body></html>`); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  for (const [width, height, theme] of [[1280, 900, 'light'], [1280, 900, 'dark'], [390, 844, 'light'], [360, 740, 'dark']]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    await context.addCookies([{ name: 'theme', value: theme, url }]);
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    const shot = async name => { if (process.argv[3]) { await mkdir(resolve(process.argv[3]), { recursive: true }); await page.screenshot({ path: join(resolve(process.argv[3]), `document-list-${name}-${width}-${theme}.png`) }); } };
    const fits = async what => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px: ${what} fits the screen`);
    const address = () => { const at = new URL(page.url()); return at.pathname + at.search; };
    await page.goto(url + tab);
    const rows = page.locator('.todo-row'), fold = page.getByRole('button', { name: /Готово: 4/ }), drawer = page.locator('.doc-drawer');

    // What to do is on top, the rest is one line.
    await page.getByRole('heading', { name: /Нужно сделать: 4|4 дела|Осталось/ }).or(page.locator('.todo-head h2')).first().waitFor();
    assert.equal(await rows.count(), 4, 'only what needs an employee is open');
    assert.deepEqual(await page.locator('.todo-action').allInnerTexts(), ['Загрузить', 'Проверить', 'Проверить'], 'one button per line, nothing to press while a document is read');
    for (const box of await rows.evaluateAll(all => all.map(row => row.getBoundingClientRect().height))) assert.ok(box >= 44, 'a line is large enough for a thumb');
    await fits('the list'); await shot('list');
    await fold.click(); assert.equal(await rows.count(), 8); await fold.click(); assert.equal(await rows.count(), 4);
    // «Удалить» ends every line that is a document, and only those; the document itself is not opened by it.
    const trash = page.locator('.todo-delete'), packing = page.locator('.todo-line').filter({ hasText: 'Упаковочный лист' });
    assert.equal(await trash.count(), 3, 'a missing document has nothing to delete');
    for (const box of await trash.evaluateAll(all => all.map(button => button.getBoundingClientRect().height))) assert.ok(box >= 44, 'the button is large enough for a thumb');
    await packing.locator('.todo-delete').click(); assert.equal(address(), tab, 'the document is not opened');
    assert.match(await packing.innerText(), /другая поставка/); await fits('deleting in the list'); await shot('line-delete');
    await page.getByRole('button', { name: /^Удалить: Инвойс/ }).click(); assert.equal(await page.locator('.doc-delete-form').count(), 1, 'one document at a time');
    await page.keyboard.press('Escape'); assert.equal(await page.locator('.doc-delete-form').count(), 0);
    // Focus returns to the button.
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label')?.startsWith('Удалить: Инвойс'));
    await packing.locator('.todo-delete').click(); await packing.getByRole('button', { name: 'Отмена' }).click(); assert.equal(await page.locator('#listed').innerText(), '', 'nothing is sent before the second press');
    await packing.locator('.todo-delete').click(); await packing.getByRole('button', { name: 'Удалить документ' }).click();
    await page.waitForFunction(() => document.getElementById('listed').textContent);
    assert.deepEqual(JSON.parse(await page.locator('#listed').innerText()), { document_id: 'eb300000-0000-4000-8000-000000000103', return_shipment: 'eb300000-0000-4000-8000-000000000001', reason: 'Загружен по ошибке' });
    await packing.getByRole('button', { name: 'Отмена' }).click();
    await page.goto(`${url}${tab}&nodelete=1`); await rows.first().waitFor(); assert.equal(await trash.count(), 0, 'no button without the right'); await page.goto(url + tab); await rows.first().waitFor();
    const search = page.getByRole('searchbox', { name: 'Найти документ' });
    await search.fill('cmr'); assert.equal(await rows.count(), 2, 'the search looks at what is folded too');
    await search.fill('нет такого'); assert.match(await page.getByRole('status').innerText(), /ничего не найдено/);
    await search.fill('');

    // Menus: one press of Esc closes the menu, focus returns to its button.
    const add = page.getByRole('button', { name: '+ Добавить' });
    await add.click(); await page.getByRole('link', { name: /Из папки Google Drive/ }).waitFor(); await fits('the open menu'); await shot('menu');
    const pop = await page.locator('.todo-pop:not([hidden])').boundingBox(); assert.ok(pop.x >= 0 && pop.x + pop.width <= width, 'the menu is inside the screen');
    await page.keyboard.press('Escape'); assert.equal(await page.locator('.todo-pop:not([hidden])').count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '+ Добавить');
    await add.click(); await page.locator('h1').click(); assert.equal(await page.locator('.todo-pop:not([hidden])').count(), 0, 'a click outside closes it');
    await add.click(); await page.getByRole('link', { name: 'Файлы с компьютера' }).click(); await drawer.waitFor();
    assert.equal(address(), `${tab}&panel=upload`); assert.equal(await page.locator('.todo-pop:not([hidden])').count(), 0, 'a chosen step closes the menu');
    // A file is a card: its type, its name and a refusal are read in full without scrolling sideways.
    await drawer.locator('input[type="file"]').setInputFiles([{ name: 'invoice PI-2041.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') }, { name: 'ОченьДлинноеНазваниеФайлаБезПробеловОтСканераПоставщика_0004.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') }]);
    assert.equal(await drawer.locator('.bulk-upload-toolbar .primary').count(), 1, 'one main button at a time');
    await drawer.getByLabel(/^Тип для ОченьДлинное/).selectOption('t-cert');
    await drawer.getByRole('button', { name: 'Загрузить отмеченные (2)' }).click(); await drawer.locator('.bulk-error').nth(1).waitFor();
    assert.equal(await drawer.locator('.bulk-error').first().innerText(), refusal);
    await shot('upload');
    assert.deepEqual(await drawer.evaluate(node => [node, ...node.querySelectorAll('.table-wrap,.bulk-upload-table,.bulk-upload-table tbody :is(tr,td)')].filter(part => part.scrollWidth > part.clientWidth + 1).map(part => `${part.tagName}.${part.className} ${part.scrollWidth}>${part.clientWidth}`)), [], `${width}px: the files and the refusal fit the panel`);
    await page.keyboard.press('Escape'); await drawer.waitFor({ state: 'detached' }); assert.equal(address(), tab);

    // A document opens over the list and is in the address.
    await page.locator(`a.todo-row[data-document="${invoice}"]`).click(); await drawer.waitFor();
    assert.equal(address(), `${tab}&doc=${invoice}`);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'dialog', 'focus moves to the document');
    assert.equal(await page.evaluate(() => document.documentElement.style.overflow), 'hidden', 'the list does not scroll under it');
    await page.locator('.doc-sheet img').evaluate(image => image.decode());
    const box = await drawer.boundingBox(); assert.ok(Math.abs(box.x + box.width - width) <= 1 && (width > 700 ? box.x > 40 : box.x <= 1), `${width}px: on the right, the whole screen on a phone`);
    assert.equal(await drawer.evaluate(node => node.scrollWidth <= node.clientWidth), true, `${width}px: the document fits the panel`);
    await shot('document');
    for (let i = 0; i < 14; i++) await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('.doc-drawer'))), true, 'Tab stays in the open document');

    // ✎ per value; what was not opened is sent as it was read, with the document the form belongs to.
    assert.equal(await drawer.locator('input:visible:not([type="checkbox"])').count(), 0, 'no rows of open inputs');
    await drawer.getByRole('button', { name: 'Изменить: Номер инвойса' }).click();
    const number = drawer.getByLabel('Номер инвойса'); await number.fill('PI-2041/A');
    await page.keyboard.press('Escape'); assert.ok(await drawer.isVisible(), 'Esc in a field leaves the field, not the document');
    await drawer.getByRole('button', { name: 'Всё верно' }).click();
    const sent = JSON.parse(await page.locator('#sent').innerText());
    assert.equal(sent.field_invoice_number, 'PI-2041/A'); assert.equal(sent.field_gross_weight_kg, '12480'); assert.equal(sent.field_invoice_date, '2026-12-09'); assert.equal(sent.field_seals, '');
    assert.equal(sent.doc, invoice); assert.equal(sent.return_shipment, 'eb300000-0000-4000-8000-000000000001');

    // «Удалить» is one button; the reason and the second press open in its place, nothing is sent before it.
    const remove = drawer.locator('.doc-delete');
    assert.equal(await remove.locator('form').isVisible(), false, 'the form of deleting is not open by itself');
    const [button, neighbour] = await Promise.all([remove.locator('summary').boundingBox(), drawer.getByRole('link', { name: 'Скачать' }).boundingBox()]);
    assert.ok(Math.abs(button.height - neighbour.height) <= 1, `${width}px: «Удалить» looks like the buttons beside it`);
    await remove.locator('summary').click();
    assert.equal(await drawer.getByLabel('Причина').inputValue(), 'Загружен по ошибке'); assert.equal(await page.locator('#deleted').innerText(), '');
    assert.match(await remove.innerText(), /На Google Drive ничего не изменится/); assert.match(await remove.innerText(), /IMP-2026-0042/);
    await remove.scrollIntoViewIfNeeded(); await shot('delete');
    assert.equal(await drawer.evaluate(node => node.scrollWidth <= node.clientWidth), true, `${width}px: the form of deleting fits the panel`);
    await drawer.getByRole('button', { name: 'Удалить документ' }).click();
    await page.waitForFunction(() => document.getElementById('deleted').textContent);
    const deletion = JSON.parse(await page.locator('#deleted').innerText());
    assert.deepEqual(deletion, { document_id: invoice, reason: 'Загружен по ошибке', doc: invoice, return_shipment: 'eb300000-0000-4000-8000-000000000001' });
    await page.goBack(); await drawer.waitFor({ state: 'detached' }); assert.equal(address(), tab, 'the browser’s Back closes the document');
    await page.goForward(); await drawer.waitFor(); await drawer.getByRole('link', { name: 'Закрыть' }).click(); await drawer.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.documentElement.style.overflow), '', 'the page scrolls again');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('PASS documents as a list of things to do: desktop and phone, light and dark');
} finally {
  await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true });
}
