// The answer read aloud (owner decision of 05.12.2026, docs/ai-assistant.md «Ответ голосом»): the computer's own Russian
// voice reads a short text built from the answer — by itself after a spoken question, after every question, or never,
// as the employee chooses; «Прослушать ответ» reads any answer. Esc, the microphone, a new question, a new
// conversation and closing the panel stop the reading. A network voice is never used; without a Russian voice of the
// computer the panel says how to add one. Real component, the browser's voices replaced by a recording stand-in,
// Chromium's synthetic microphone, synthetic server answers.
// Usage: node scripts/test-assistant-read-aloud-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-assistant-read-ui-'));
const id = 'eb300000-0000-4000-8000-000000000001';
const shots = process.argv[3] ? resolve(process.argv[3]) : null;
const LOCAL = { name: 'Microsoft Irina', lang: 'ru-RU', localService: true, default: false, voiceURI: 'irina' };
const NETWORK = { name: 'Google русский', lang: 'ru-RU', localService: false, default: true, voiceURI: 'google-ru' };
const ENGLISH = { name: 'Microsoft David', lang: 'en-US', localService: true, default: false, voiceURI: 'david' };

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
  browser = await chromium.launch({ headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const answer = { facts: [{ subject: 'Поставка IMP-2026-0041', values: [{ field: 'status', label: 'Статус', value: 'В пути' }, { field: 'eta', label: 'Прибытие', value: '2026-12-09' },
    { field: 'contact_phone', label: 'Телефон', value: '+7 701 000 00 00', kind: 'protected' }], source: { tool: 'get_shipment', row: 0 } }],
    commentary: [{ kind: 'explanation', text: 'Машина на границе, документы получены.' }], rejected: [], limitations: [], toolsUsed: ['get_shipment'] };
  const heard = 'Поставка IMP-2026-0041. Статус: В пути; Прибытие: 9 декабря 2026. Пояснение модели, не проверено: Машина на границе, документы получены.';

  async function open(width, height, voices) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    const page = await context.newPage();
    const state = { errors: [], questions: [] };
    page.on('pageerror', e => state.errors.push(e.message));
    // The browser's voices: a stand-in that records what is read, with which voice, and every stop.
    await page.addInitScript(list => {
      window.__spoken = []; window.__cancels = 0; window.__pieceMs = 250;
      class Utterance { constructor(text) { this.text = text; this.voice = null; this.lang = ''; this.onend = null; this.onerror = null; } }
      const queue = []; let timer = null;
      const synth = new EventTarget();
      synth.speaking = false;
      synth.getVoices = () => list;
      const next = () => {
        const piece = queue.shift();
        if (!piece) { synth.speaking = false; return; }
        synth.speaking = true;
        window.__spoken.push({ text: piece.text, voice: piece.voice?.name ?? null, lang: piece.lang });
        timer = setTimeout(() => { piece.onend?.(); next(); }, window.__pieceMs);
      };
      synth.speak = piece => { queue.push(piece); if (!synth.speaking) next(); };
      synth.cancel = () => { window.__cancels += 1; queue.length = 0; clearTimeout(timer); synth.speaking = false; };
      Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
      window.SpeechSynthesisUtterance = Utterance;
    }, voices);
    await page.route('**/*', async route => {
      const request = route.request();
      if (!request.url().startsWith(url)) return route.abort();
      if (request.url().endsWith('/api/assistant/status')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ available: true, used: 3, limit: 50, operationsEnabled: false, voice: true }) });
      if (request.url().endsWith('/api/assistant/speech')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, text: 'Где сейчас машина этой поставки?' }) });
      if (request.url().endsWith('/api/assistant')) {
        state.questions.push(request.postDataJSON());
        return route.fulfill({ contentType: 'application/x-ndjson', body: `${JSON.stringify({ type: 'result', answer, requestsUsed: 4, requestLimit: 50 })}\n` });
      }
      return route.continue();
    });
    await page.goto(`${url}/shipments/${id}`);
    await page.getByRole('button', { name: /Ассистент/ }).waitFor();
    const dock = page.getByRole('complementary', { name: 'Ассистент' });
    const spoken = () => page.evaluate(() => window.__spoken);
    const ask = async text => {
      const before = state.questions.length;
      await dock.getByLabel('Вопрос').fill(text);
      await dock.getByLabel('Вопрос').press('Enter');
      await page.waitForFunction(count => document.querySelectorAll('.assistant-answer').length && window.__questions !== count, before);
      await dock.getByText('Машина на границе, документы получены.').waitFor();
      assert.equal(state.questions.length, before + 1);
    };
    return { context, page, state, dock, spoken, ask };
  }

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const { context, page, state, dock, spoken, ask } = await open(width, height, [NETWORK, ENGLISH, LOCAL]);
    await page.keyboard.press('Control+Slash');
    await dock.waitFor();
    const mode = dock.getByLabel('Читать ответ вслух');
    assert.equal(await mode.inputValue(), 'voice', 'answers to spoken questions are read by default');

    // A typed question is not read by default; «Прослушать ответ» reads it with the computer's Russian voice only.
    await ask('Что с поставкой?');
    await page.waitForTimeout(400);
    assert.deepEqual(await spoken(), [], 'a typed question is not read by default');
    await dock.getByRole('button', { name: 'Прослушать ответ' }).click();
    await dock.getByRole('button', { name: 'Остановить чтение' }).waitFor();
    await dock.getByRole('button', { name: 'Прослушать ответ' }).waitFor();
    const read = await spoken();
    assert.equal(read.map(piece => piece.text).join(' '), heard, 'the short text built from the answer');
    assert.ok(read.every(piece => piece.voice === 'Microsoft Irina' && piece.lang === 'ru-RU'), 'only the computer\'s own Russian voice, never a network one');
    assert.doesNotMatch(JSON.stringify(read), /701/, 'no phone numbers read out');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px: no horizontal scroll`);
    if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: join(shots, `assistant-read-aloud-${width}.png`) }); }

    // A spoken question: the answer is read by itself.
    await page.evaluate(() => { window.__spoken = []; });
    await page.keyboard.press('Control+Shift+Slash');
    await dock.locator('.assistant-voice-live').waitFor();
    await page.waitForTimeout(900);
    await page.keyboard.press('Control+Shift+Slash');
    await dock.getByText('Распознано. Проверьте текст').waitFor();
    await dock.getByLabel('Вопрос').press('Enter');
    await page.waitForFunction(() => window.__spoken.length > 0);
    assert.equal(state.questions.at(-1).question, 'Где сейчас машина этой поставки?');
    assert.match((await spoken())[0].text, /^Поставка IMP-2026-0041/);

    // Esc stops the reading and leaves the panel open; the next Esc closes the panel.
    await page.evaluate(() => { window.__pieceMs = 5000; window.__spoken = []; });
    await dock.getByRole('button', { name: 'Прослушать ответ' }).click();
    await dock.getByRole('button', { name: 'Остановить чтение' }).waitFor();
    const cancels = await page.evaluate(() => window.__cancels);
    await page.keyboard.press('Escape');
    await dock.getByRole('button', { name: 'Прослушать ответ' }).waitFor();
    assert.ok(await page.evaluate(() => window.__cancels) > cancels, 'Esc stops the reading');
    assert.equal(await dock.isVisible(), true, 'and not the panel');
    await dock.getByRole('button', { name: 'Прослушать ответ' }).focus();
    await page.keyboard.press('Escape');
    await dock.waitFor({ state: 'hidden' });

    // The microphone, closing the panel and a new conversation stop the reading too.
    await page.keyboard.press('Control+Slash');
    await dock.getByRole('button', { name: 'Прослушать ответ' }).click();
    await dock.getByRole('button', { name: 'Остановить чтение' }).waitFor();
    await dock.getByRole('button', { name: 'Голосом' }).click();
    await dock.locator('.assistant-voice-live').waitFor();
    await dock.getByRole('button', { name: 'Прослушать ответ' }).waitFor();
    assert.equal(await page.evaluate(() => window.speechSynthesis.speaking), false, 'the microphone does not hear the reading');
    await dock.getByRole('button', { name: 'Отмена' }).click();
    await dock.getByRole('button', { name: 'Прослушать ответ' }).click();
    await dock.getByRole('button', { name: 'Закрыть' }).click();
    await dock.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.speechSynthesis.speaking), false, 'closing the panel stops the reading');
    await page.keyboard.press('Control+Slash');
    await dock.getByRole('button', { name: 'Прослушать ответ' }).click();
    await dock.getByRole('button', { name: 'Новая беседа' }).click();
    assert.equal(await page.evaluate(() => window.speechSynthesis.speaking), false, 'a new conversation stops the reading');

    // «Всегда» reads typed answers too and stays chosen on this computer; «нет» reads none, not even spoken ones.
    await page.evaluate(() => { window.__pieceMs = 50; });
    await mode.selectOption('always');
    await page.reload();
    await page.getByRole('button', { name: /Ассистент/ }).waitFor();
    await page.keyboard.press('Control+Slash');
    await dock.waitFor();
    assert.equal(await mode.inputValue(), 'always', 'the choice is remembered');
    await ask('Что с поставкой?');
    await page.waitForFunction(() => window.__spoken.length > 0);
    await mode.selectOption('never');
    await page.evaluate(() => { window.__spoken = []; });
    await page.keyboard.press('Control+Shift+Slash');
    await dock.locator('.assistant-voice-live').waitFor();
    await page.waitForTimeout(800);
    await page.keyboard.press('Control+Shift+Slash');
    await dock.getByText('Распознано. Проверьте текст').waitFor();
    await dock.getByLabel('Вопрос').press('Enter');
    await page.waitForTimeout(500);
    assert.deepEqual(await spoken(), [], '«нет» reads nothing');
    assert.deepEqual(state.errors, []);
    console.log(`PASS ${width}px: read on spoken questions by default, «Прослушать ответ», local Russian voice only, no contacts, Esc/microphone/closing/new conversation stop, choice remembered, «нет»`);
    await context.close();
  }

  // A computer without a Russian voice of its own: no network voice instead, and a hint how to add one.
  {
    const { context, page, state, dock, spoken, ask } = await open(1440, 900, [NETWORK, ENGLISH]);
    await page.keyboard.press('Control+Slash');
    await dock.waitFor();
    await dock.getByLabel('Читать ответ вслух').selectOption('always');
    await dock.getByText('Чтобы слушать ответы, добавьте на компьютер русский голос').waitFor();
    await ask('Что с поставкой?');
    await page.waitForTimeout(400);
    assert.deepEqual(await spoken(), [], 'nothing is read by a network voice');
    assert.equal(await dock.getByRole('button', { name: 'Прослушать ответ' }).count(), 0);
    assert.deepEqual(state.errors, []);
    await context.close();
  }
  console.log('PASS without a Russian voice of the computer: nothing read, a hint how to add one');
} finally {
  await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true });
}
