// The voice question (owner decision of 05.12.2026, docs/ai-assistant.md «Вопрос голосом»): Ctrl + Shift + / or
// «Голосом» records from the microphone; «Готово» or the keys again send the recording as 16 kHz mono WAV; the text
// lands in the question field to be checked, and only Enter or «Спросить» asks the assistant. Esc, «Отмена» and closing
// the panel drop a recording without sending it; the microphone is released every time; a refused microphone and a
// failed recognition are explained. Real component, Chromium's synthetic microphone, synthetic server answers.
// Usage: node scripts/test-assistant-voice-ui.mjs [playwright module] [screenshot folder]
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
const output = await mkdtemp(join(tmpdir(), 'nexus-assistant-voice-ui-'));
const id = 'eb300000-0000-4000-8000-000000000001';
const shots = process.argv[3] ? resolve(process.argv[3]) : null;

// What the server accepts (src/lib/agent/wav.ts): the canonical 44-byte header of 16 kHz mono 16-bit PCM.
function readWav(buffer) {
  assert.equal(buffer.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buffer.readUInt32LE(4), buffer.length - 8);
  assert.equal(buffer.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.deepEqual([buffer.readUInt16LE(20), buffer.readUInt16LE(22), buffer.readUInt32LE(24), buffer.readUInt16LE(34)], [1, 1, 16000, 16]);
  assert.equal(buffer.toString('ascii', 36, 40), 'data');
  assert.equal(buffer.readUInt32LE(40), buffer.length - 44);
  let sum = 0;
  for (let at = 44; at < buffer.length; at += 2) sum += (buffer.readInt16LE(at) / 32768) ** 2;
  return { seconds: (buffer.length - 44) / 32000, rms: Math.sqrt(sum / ((buffer.length - 44) / 2)) };
}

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
  // Chromium's synthetic microphone (a tone), allowed without the browser's question.
  browser = await chromium.launch({ headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const answer = { facts: [], commentary: [{ kind: 'explanation', text: 'Машина на границе, документы получены.' }], rejected: [], limitations: [], toolsUsed: ['get_shipment'] };

  async function open(width, height, { voice = true, clock = false } = {}) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: Number(process.env.NEXUS_SCREENSHOT_SCALE ?? 1) });
    const state = { errors: [], questions: [], recordings: [], speech: [] };
    page.on('pageerror', e => state.errors.push(e.message));
    // Every microphone stream the page gets, to check that each is released; a refusal on demand.
    await page.addInitScript(() => {
      window.__streams = [];
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        if (window.__denyMicrophone) throw new DOMException('Permission denied', 'NotAllowedError');
        const stream = await original(constraints);
        window.__streams.push(stream);
        return stream;
      };
    });
    if (clock) await page.clock.install();
    await page.route('**/*', async route => {
      const request = route.request();
      if (!request.url().startsWith(url)) return route.abort();
      if (request.url().endsWith('/api/assistant/status')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ available: true, used: 3, limit: 50, operationsEnabled: false, voice }) });
      if (request.url().endsWith('/api/assistant/speech')) {
        assert.equal(request.method(), 'POST');
        assert.equal(request.headers()['content-type'], 'audio/wav');
        state.recordings.push(readWav(request.postDataBuffer()));
        const reply = state.speech.shift() ?? { ok: true, text: 'Где сейчас машина этой поставки?' };
        return route.fulfill({ status: reply.ok ? 200 : 422, contentType: 'application/json', body: JSON.stringify(reply) });
      }
      if (request.url().endsWith('/api/assistant')) {
        state.questions.push(request.postDataJSON());
        return route.fulfill({ contentType: 'application/x-ndjson', body: `${JSON.stringify({ type: 'result', answer, requestsUsed: 4, requestLimit: 50 })}\n` });
      }
      return route.continue();
    });
    await page.goto(`${url}/shipments/${id}`);
    await page.getByRole('button', { name: /Ассистент/ }).waitFor();
    const dock = page.getByRole('complementary', { name: 'Ассистент' });
    const live = () => page.evaluate(() => window.__streams.flatMap(stream => stream.getTracks()).filter(track => track.readyState === 'live').length);
    return { page, state, dock, live };
  }

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const { page, state, dock, live } = await open(width, height);
    const field = dock.getByLabel('Вопрос');
    const recording = dock.locator('.assistant-voice-live');

    // Ctrl + Shift + / on a closed panel opens it and starts recording; the same keys finish the recording.
    await page.keyboard.press('Control+Shift+Slash');
    await dock.waitFor();
    await recording.waitFor();
    assert.equal(await live(), 1, 'the microphone is on while recording');
    // React moves the focus just after it draws the buttons (1–145 ms measured), so wait for it instead of reading once.
    await page.waitForFunction(() => document.activeElement?.textContent === 'Готово', null, { timeout: 5000 })
      .catch(() => assert.fail('«Готово» takes the focus'));
    await page.waitForTimeout(1300);
    assert.match(await recording.innerText(), /Идёт запись 0:01 из 1:00/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px: no horizontal scroll while recording`);
    assert.equal(await page.evaluate(() => { const panel = document.querySelector('.assistant-panel-dock'); return panel.scrollWidth <= panel.clientWidth; }), true, 'the recording controls fit the panel');
    if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: join(shots, `assistant-voice-recording-${width}.png`) }); }
    await page.keyboard.press('Control+Shift+Slash');
    await dock.getByText('Распознано. Проверьте текст').waitFor();
    assert.equal(state.recordings.length, 1);
    assert.ok(state.recordings[0].seconds >= 1 && state.recordings[0].seconds <= 4, `the recording's length (${state.recordings[0].seconds} s)`);
    assert.ok(state.recordings[0].rms > 0.01, 'the microphone was heard');
    assert.equal(await live(), 0, 'the microphone is released');
    assert.equal(await field.inputValue(), 'Где сейчас машина этой поставки?', 'the text lands in the question field');
    await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'question');
    assert.equal(state.questions.length, 0, 'nothing is asked before the employee checks the text');
    if (shots) await page.screenshot({ path: join(shots, `assistant-voice-heard-${width}.png`) });

    // Enter asks the checked text, with the page, as any question.
    await field.press('Enter');
    await dock.getByText('Машина на границе, документы получены.').waitFor();
    assert.equal(state.questions.length, 1);
    assert.equal(state.questions[0].question, 'Где сейчас машина этой поставки?');
    assert.equal(state.questions[0].page, `/shipments/${id}`);
    assert.equal(await dock.getByText('Распознано. Проверьте текст').count(), 0, 'the hint goes once asked');

    // The next spoken question replaces the question already asked; it is not added to it.
    state.speech.push({ ok: true, text: 'А что с документами?' });
    await dock.getByRole('button', { name: 'Голосом' }).click();
    await recording.waitFor();
    await page.waitForTimeout(800);
    await dock.getByRole('button', { name: 'Готово' }).click();
    await page.waitForFunction(() => document.querySelector('textarea[name=question]')?.value === 'А что с документами?');
    assert.equal(state.recordings.length, 2);

    // «Голосом» and «Готово»: the text joins what is already typed.
    await field.fill('Коротко:');
    state.speech.push({ ok: true, text: 'остатки по складу Алматы' });
    await dock.getByRole('button', { name: 'Голосом' }).click();
    await recording.waitFor();
    await page.waitForTimeout(800);
    await dock.getByRole('button', { name: 'Готово' }).click();
    await page.waitForFunction(() => document.querySelector('textarea[name=question]')?.value === 'Коротко: остатки по складу Алматы');
    assert.equal(state.recordings.length, 3);

    // Esc drops a recording without sending it and leaves the panel open; the next Esc closes the panel.
    await dock.getByRole('button', { name: 'Голосом' }).click();
    await recording.waitFor();
    await page.waitForTimeout(500);
    await page.keyboard.press('Escape');
    await recording.waitFor({ state: 'detached' });
    assert.equal(await dock.isVisible(), true, 'Esc drops the recording, not the panel');
    assert.equal(await live(), 0);
    await page.waitForTimeout(300);
    assert.equal(state.recordings.length, 3, 'a dropped recording is not sent');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Голосом', 'the focus comes back to «Голосом»');
    await page.keyboard.press('Escape');
    await dock.waitFor({ state: 'hidden' });

    // Closing the panel drops a recording too; so does «Отмена».
    await page.keyboard.press('Control+Shift+Slash');
    await recording.waitFor();
    await dock.getByRole('button', { name: 'Закрыть' }).click();
    await dock.waitFor({ state: 'hidden' });
    await page.waitForTimeout(300);
    assert.equal(await live(), 0, 'closing the panel releases the microphone');
    assert.equal(state.recordings.length, 3, 'nor is a recording of a closed panel');
    await page.keyboard.press('Control+Slash');
    await dock.getByRole('button', { name: 'Голосом' }).click();
    await recording.waitFor();
    await dock.getByRole('button', { name: 'Отмена' }).click();
    await recording.waitFor({ state: 'detached' });
    assert.equal(await live(), 0);
    assert.equal(state.recordings.length, 3);
    // A new recording right after a dropped one is not cut short by the old one ending late.
    await dock.getByRole('button', { name: 'Голосом' }).click();
    await recording.waitFor();
    await dock.getByRole('button', { name: 'Отмена' }).click();
    await dock.getByRole('button', { name: 'Голосом' }).click();
    await recording.waitFor();
    await page.waitForTimeout(800);
    assert.equal(await live(), 1, 'the new recording keeps its microphone');
    state.speech.push({ ok: true, text: 'и по Шымкенту' });
    await dock.getByRole('button', { name: 'Готово' }).click();
    await page.waitForFunction(() => document.querySelector('textarea[name=question]')?.value.endsWith('и по Шымкенту'));
    assert.equal(state.recordings.length, 4);
    assert.equal(await live(), 0);

    // A failed recognition is explained and leaves the question as it was.
    await field.fill('Мой вопрос');
    state.speech.push({ ok: false, error: 'В записи не удалось разобрать слова. Запишите вопрос ещё раз.' });
    await dock.getByRole('button', { name: 'Голосом' }).click();
    await recording.waitFor();
    await page.waitForTimeout(700);
    await dock.getByRole('button', { name: 'Готово' }).click();
    await dock.getByRole('alert').filter({ hasText: 'В записи не удалось разобрать слова' }).waitFor();
    assert.equal(await field.inputValue(), 'Мой вопрос');

    // A microphone the browser refuses is explained; nothing is recorded.
    await page.evaluate(() => { window.__denyMicrophone = true; });
    await dock.getByRole('button', { name: 'Голосом' }).click();
    await dock.getByRole('alert').filter({ hasText: 'Браузер не дал доступ к микрофону' }).waitFor();
    assert.equal(await recording.count(), 0);
    assert.deepEqual(state.errors, []);
    console.log(`PASS ${width}px: Ctrl + Shift + / and «Голосом», 16 kHz WAV, text to check, Enter asks, Esc/«Отмена»/closing drop, microphone released, refusals explained`);
    await page.close();
  }

  // A recording stops by itself at a minute, the limit the server accepts.
  {
    const { page, state, dock, live } = await open(1440, 900, { clock: true });
    await page.keyboard.press('Control+Shift+Slash');
    await dock.locator('.assistant-voice-live').waitFor();
    await page.waitForTimeout(1000);
    await page.clock.runFor(60_500);
    await page.waitForFunction(() => document.querySelector('textarea[name=question]')?.value === 'Где сейчас машина этой поставки?');
    assert.equal(state.recordings.length, 1, 'sent after a minute without «Готово»');
    assert.equal(await live(), 0);
    assert.deepEqual(state.errors, []);
    await page.close();
  }

  // No voice where the owner has not turned it on.
  {
    const { page, dock } = await open(1440, 900, { voice: false });
    await page.keyboard.press('Control+Slash');
    await dock.waitFor();
    assert.equal(await dock.getByRole('button', { name: 'Голосом' }).count(), 0);
    await page.keyboard.press('Control+Shift+Slash');
    await page.waitForTimeout(300);
    assert.equal(await dock.locator('.assistant-voice-live').count(), 0, 'the keys do nothing');
    await page.close();
  }
  console.log('PASS a recording stops by itself at a minute; no voice where it is off');
} finally {
  await browser?.close(); server?.close(); await rm(output, { recursive: true, force: true });
}
