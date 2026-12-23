// «Банк: выписки» (owner decision of 23.12.2026, docs/bank-screen.md): one list of payments, a card beside it, the next
// payment after a decision. The real page over synthetic payments. Chromium, computer and phone, light and dark.
// Usage: node scripts/test-bank-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-bank-ui-'));
const mock = name => join(root, 'tests/ui', name);
let browser, server;
try {
  await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
    entry: join(root, 'tests/ui/bank.browser.tsx'), output: { path: output, filename: 'app.js' },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) })],
    resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { 'server-only$': mock('nothing.mock.tsx'), 'next/link$': mock('next-link.mock.tsx'), 'next/navigation$': mock('next-navigation-address.mock.ts'),
      '@/lib/auth/access$': mock('access-data.mock.ts'), '@/components/app-sidebar$': mock('nothing.mock.tsx'), '@/app/finance/bank/actions$': mock('bank-actions.mock.ts'),
      '@/app/finance/receivables/actions$': mock('bank-actions.mock.ts'), '@/app/finance/receivables/import-actions$': join(root, 'tests/finance/import-preview.mock.ts'), '@': join(root, 'src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: join(root, 'scripts/test-tsx-loader.mjs') }] },
  }, (error, stats) => error || stats.hasErrors() ? fail(error || Error(stats.toString({ all: false, errors: true }))) : done()));
  const js = await readFile(join(output, 'app.js'));
  const css = (await readFile(join(root, 'src/app/globals.css'), 'utf8')).replace(/@import[^;]+;/g, '');
  const font = await readFile(join(root, 'src/app/fonts/GolosText-Variable.ttf'));
  const fonts = '@font-face{font-family:FixtureBody;src:url(/font.ttf);font-weight:400 700}:root{--font-body:FixtureBody;--font-display:FixtureBody}*{box-sizing:border-box}body{font-family:FixtureBody,sans-serif;margin:0}.app-shell{display:block!important}a{color:inherit;text-decoration:inherit}#sent{display:none}';
  server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const theme = /theme=dark/.test(request.headers.cookie ?? '') ? 'dark' : 'light';
    if (request.url === '/font.ttf') { response.setHeader('Content-Type', 'font/ttf'); response.end(font); }
    else if (request.url === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(js); }
    else { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(`<!doctype html><html lang="ru" data-theme="${theme}"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${fonts}${css}</style><body><div id="root"></div><script src="/app.js"></script></body></html>`); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  const uuid = (group, n) => `${group}000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  browser = await chromium.launch({ headless: true });
  for (const [width, height, theme] of [[1280, 900, 'light'], [1280, 900, 'dark'], [390, 844, 'light'], [360, 740, 'dark']]) {
    const phone = width < 900;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    await context.addCookies([{ name: 'theme', value: theme, url }]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    const shot = async name => { if (process.argv[3]) { await mkdir(resolve(process.argv[3]), { recursive: true }); await page.screenshot({ path: join(resolve(process.argv[3]), `bank-${name}-${width}-${theme}.png`) }); } };
    const fits = async what => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px: ${what} fits the screen`);
    const card = page.locator('.bank-card'), rows = page.locator('.bank-row'), chip = name => page.locator('.list-chip').filter({ hasText: name });
    const row = name => rows.filter({ hasText: name }), at = key => new URL(page.url()).searchParams.get(key);
    const press = name => card.getByRole('button', { name, exact: true }).click();
    const opened = async text => { await card.getByText(text, { exact: false }).first().waitFor(); };
    const sent = async text => { await page.waitForFunction(text => document.getElementById('sent')?.textContent === text, text).catch(async () => assert.equal(await page.locator('#sent').textContent(), text)); };
    const left = async n => { await page.waitForFunction(n => document.querySelectorAll('.bank-row').length === n, n).catch(async () => assert.equal(await rows.count(), n)); };
    const open = async path => { await page.goto(`${url}/finance/bank${path}`); await page.getByRole('heading', { name: 'Банк: выписки' }).waitFor(); };

    // One list, the newest first, incoming and outgoing together; a computer opens the first one beside it.
    await open('');
    await left(7);
    assert.match(await page.locator('.journal-found').innerText(), /Осталось разобрать: 7 платежей/);
    assert.match(await rows.first().innerText(), /Образец Ритейл[\s\S]*07\.12\.2026[\s\S]*\+1\s250\s000,00 KZT/);
    assert.match(await row('Образцовый перевозчик').innerText(), /−275\s000,00 KZT/);
    assert.equal(await card.isVisible(), !phone, 'a phone starts with the list');
    await fits('the list'); await shot('list');
    if (phone) await rows.first().click();
    assert.equal(await rows.first().isVisible(), !phone, 'and shows the card instead of it');

    // The customer proposed by the same name; one press, and the next payment is open.
    await opened('название совпадает, БИН проверьте');
    await fits('a card with a proposal'); await shot('proposal');
    await press('Разнести на этого покупателя');
    await sent(`line_id=${uuid('a1', 1)}|action=match|customer_id=${uuid('c1', 2)}|action:resolve`);
    await page.getByText('Платёж разнесён. Открыт следующий платёж', { exact: true }).waitFor();
    assert.equal(at('line'), uuid('a1', 2));
    await opened('Этот БИН указан в 2 карточках');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('bank-card')), true, 'the keyboard goes on from the card');
    // Two cards with one BIN: nothing is proposed, both are offered.
    assert.deepEqual(await card.locator('.bank-find li').allInnerTexts(), ['Двойник Север\nБИН 990000000024', 'Двойник Юг\nБИН 990000000024']);
    assert.equal(await card.getByRole('button', { name: 'Разнести на этого покупателя' }).count(), 0);
    // Any customer by a part of a name; more than eight are counted.
    const find = card.getByRole('searchbox', { name: 'Найти покупателя' });
    await find.fill('магазин'); assert.equal(await card.locator('.bank-find li').count(), 8); await opened('Ещё 4: уточните название.');
    await find.fill('нет такого'); await opened('Такого покупателя нет.');
    await find.fill('елочка'); await card.getByRole('button', { name: /Ёлочка Трейд/ }).click();
    await opened('БИН 990000000022'); await press('Другой покупатель');
    await card.getByRole('button', { name: /Ёлочка Трейд/ }).click();
    await press('Разнести на этого покупателя');
    await sent(`line_id=${uuid('a1', 2)}|action=match|customer_id=${uuid('c1', 1)}|action:resolve`);

    // A payment out: the payment entered by hand first, then the invoice found by its number; only what fits can be paid.
    await opened('Уже внесена оплата 275');
    assert.equal(at('line'), uuid('b1', 1));
    await opened('номер 41 есть в назначении, сумма равна остатку'); await opened('списание больше остатка — только как аванс');
    assert.equal(await card.getByRole('button', { name: 'Внести оплату' }).count(), 1);
    assert.equal(await card.locator('.bank-options .primary').count(), 1, 'one main button');
    assert.equal(await card.locator('b').filter({ hasText: 'без НДС' }).count(), 0, 'the purpose is shown as text');
    await fits('a payment out'); await shot('outgoing');
    await press('Внести оплату');
    await sent(`line_id=${uuid('b1', 1)}|expense_id=${uuid('e2', 41)}|action:pay`);
    await opened('Неизвестный плательщик'); await left(4);
    assert.equal(await card.getByText('Подсказка', { exact: false }).count(), 0, 'an unknown payer has no proposal');

    // A refusal leaves the same payment open; then it is marked and the next one comes.
    await card.getByText('Это не оплата покупателя', { exact: true }).click();
    await card.getByLabel('Что это за деньги').fill('отказ'); await press('Отметить');
    await page.getByRole('alert').getByText('База не приняла решение').waitFor(); assert.equal(at('line'), uuid('a1', 3));
    // React resets a form when its action ends, after the answer is shown: what was entered must stay for a correction.
    await page.waitForFunction(() => !document.querySelector('.bank-card button[aria-busy=true],.bank-card button:disabled')); await page.waitForTimeout(150);
    assert.equal(await card.getByLabel('Что это за деньги').inputValue(), 'отказ', 'a refused note stays in the form');
    await card.getByLabel('Что это за деньги').fill('возврат займа'); await press('Отметить');
    await sent(`line_id=${uuid('a1', 3)}|action=ignore|note=возврат займа|action:resolve`);
    // A recipient missing from the directory: no advance, only the mark.
    await opened('Получателя с этим БИН нет в справочнике');
    assert.equal(await card.getByRole('button', { name: 'Внести как аванс' }).count(), 0);
    await fits('a long name'); await shot('unknown');
    await card.getByLabel('Что это за списание').selectOption('tax'); await press('Отметить');
    await sent(`line_id=${uuid('b1', 2)}|category=tax|note=|action:ignore-out`);
    // The payer whose former payment went to the customer.
    await opened('прошлые платежи этого плательщика разнесены на него'); await opened('Ёлочка Трейд');

    // One direction only; the last of it leaves the rest to be shown.
    if (phone) await press('← Все платежи');
    await chip('Списания').click(); await left(1); assert.equal(at('view'), 'out');
    if (phone) await rows.first().click();
    await opened('Открытых расходов этого получателя нет');
    await card.getByLabel('За что').selectOption('services'); await press('Внести как аванс');
    await sent(`line_id=${uuid('b1', 3)}|advance_for=services|action:advance`);
    await page.getByText('Здесь всё разобрано', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Показать всё, что осталось' }).click(); await left(1);

    // What has been decided: found by a sum, opened, taken back to work.
    const search = page.getByRole('searchbox', { name: 'Найти платёж' });
    await search.fill('1250000'); await left(1); assert.match(await rows.first().innerText(), /→ Образец Ритейл/);
    await rows.first().click(); await opened('Разнесён на');
    await press('Отменить решение');
    await sent(`line_id=${uuid('a1', 1)}|action=reset|action:resolve`);
    await opened('Чей это платёж?');
    if (phone) await press('← Все платежи');
    await search.fill(''); await chip('Разобрано').click();
    await row('Образцовый перевозчик').click(); await opened('Связано с внесённой оплатой');
    assert.equal(await card.getByRole('button', { name: 'Отменить решение' }).count(), 0, 'a payment that was made is not undone here');
    await shot('decided');

    if (phone) {
      // From the end of the list: the card is seen from its top, and the way back leads to the same row.
      const seen = locator => locator.evaluate(node => { const { top, bottom } = node.getBoundingClientRect(); return top >= -1 && Math.min(bottom, top + 60) <= innerHeight; });
      await open(''); await rows.last().scrollIntoViewIfNeeded(); await rows.last().click(); await opened('Примерный склад');
      assert.equal(await seen(card), true, 'the card from its top');
      assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('bank-card')), true);
      await page.evaluate(() => scrollTo(0, 0)); await press('← Все платежи');
      assert.equal(await seen(rows.last()), true, 'the same row'); assert.equal(at('line'), null);
    }

    // An address opens its payment; Back returns to the list; the panels over the list.
    await open(`?line=${uuid('b1', 1)}`); await opened('Уже внесена оплата'); assert.equal(await card.isVisible(), true);
    await open(''); await row('Неизвестный плательщик').click(); await opened('Неизвестный плательщик');
    await page.goBack(); assert.equal(at('line'), null);
    await page.getByRole('link', { name: 'Загрузить выписку' }).click();
    const panel = page.getByRole('dialog'); await panel.getByText('Выписка: PDF Alatau City Bank или файл для 1С', { exact: false }).waitFor();
    await fits('loading a statement'); await shot('load');
    await panel.getByRole('link', { name: 'Закрыть' }).click(); await panel.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Другие действия с банком' }).click();
    await page.getByRole('link', { name: /История загрузок/ }).click(); await panel.getByText('vypiska.pdf', { exact: true }).waitFor();

    // Without the right to decide the payments are read only; with nothing loaded the screen says what to do.
    await open('?viewer'); await left(7);
    if (phone) await rows.first().click();
    await opened('Разносит поступления сотрудник, который ведёт дебиторку.');
    assert.equal(await card.locator('form').count(), 0); assert.equal(await page.getByRole('link', { name: 'Загрузить выписку' }).count(), 0);
    await open('?nothing'); await page.getByText('Платежей пока нет. Загрузите выписку банка.', { exact: true }).waitFor();
    assert.deepEqual(errors, [], `${width}px ${theme}`);
    await context.close();
  }
  console.log('Bank screen passed on desktop and phone, light and dark.');
} finally { await browser?.close(); if (server) await new Promise(done => server.close(done)); await rm(output, { recursive: true, force: true }); }
