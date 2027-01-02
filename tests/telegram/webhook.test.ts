import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { processTelegramMessage } from "../../src/lib/telegram/pipeline.ts";
import { workerUpdate } from "../../src/lib/telegram/protocol.ts";
import { botConnection, connectBot, disconnectBot, handleTelegramWebhook, MAX_UPDATE_BYTES, webhookSecret, webhookUrl, type WebhookDeps } from "../../src/lib/telegram/webhook.ts";
import { answered, delay, harness, update, type Harness } from "./pipeline-fakes.ts";

const WORKER = "ab".repeat(32);
const SITE = "https://nexus.example.kz/api/telegram/webhook";
const post = (body: unknown, secret: string | null = webhookSecret(WORKER)) => new Request(SITE, {
  method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
  headers: { "content-type": "application/json", ...(secret === null ? {} : { "x-telegram-bot-api-secret-token": secret }) },
});
/** The route with the real pipeline on fakes; `work` is what goes on after the answer. */
function site(h: Harness, extra: Partial<WebhookDeps> = {}) {
  const work: Promise<void>[] = [];
  const started: unknown[] = [];
  const deps: WebhookDeps = { workerSecret: WORKER, defer: item => { work.push(item); },
    process: (item, claimed) => { started.push(item); return processTelegramMessage(item, { ...h.deps, onClaimed: claimed }); }, ...extra };
  return { work, started, call: (request: Request) => handleTelegramWebhook(request, deps) };
}

describe("the bot on the site: messages from Telegram", () => {
  it("answers Telegram at once and the employee after it", async () => {
    const h = harness(answered());
    h.db.delays = { "progress:session": 60 };
    const s = site(h);
    const response = await s.call(post(update(1)));
    assert.deepEqual([response.status, await response.text(), h.bot.sent.length, s.work.length], [200, "", 0, 1]);
    await s.work[0];
    assert.match(h.bot.sent[0], /Поставка NAR-2026-0007/);
    assert.equal(h.db.updates.get(1)!.status, "completed");
  });

  it("lets in only Telegram: no secret, a wrong one, the worker's own one and a server without settings are refused", async () => {
    const h = harness(answered());
    for (const secret of [null, "", "0".repeat(64), WORKER, webhookSecret(WORKER) + "0", webhookSecret("cd".repeat(32))]) {
      const s = site(h);
      assert.equal((await s.call(post(update(2), secret))).status, 403, String(secret));
      assert.equal(s.started.length, 0);
    }
    const off = site(h, { workerSecret: null });
    assert.equal((await off.call(post(update(2)))).status, 403);
    assert.equal(off.started.length + h.db.calls.length, 0);
  });

  it("the secret Telegram gets does not show the secret of the internal routes", () => {
    assert.match(webhookSecret(WORKER), /^[a-f0-9]{64}$/);
    assert.ok(!webhookSecret(WORKER).includes(WORKER.slice(0, 16)));
  });

  it("the database is down: 503, so Telegram brings the message again; then it is answered once", async () => {
    const provider = answered(), h = harness(provider), s = site(h);
    h.db.failClaim = true;
    assert.equal((await s.call(post(update(3)))).status, 503);
    assert.deepEqual([s.work.length, h.bot.sent.length, h.ledger.reservations.length], [0, 0, 0]);
    h.db.failClaim = false;
    assert.equal((await s.call(post(update(3)))).status, 200);
    assert.equal((await s.call(post(update(3)))).status, 200, "a repeated delivery is accepted and does nothing");
    await Promise.all(s.work);
    assert.deepEqual([provider.requests.length, h.ledger.reservations.length, h.bot.sent.length], [2, 1, 1]);
  });

  it("the same message twice at the same moment: one answer, one charge", async () => {
    const h = harness(answered()), s = site(h);
    const statuses = await Promise.all([s.call(post(update(4))), s.call(post(update(4)))]);
    await Promise.all(s.work);
    assert.deepEqual([statuses.map(r => r.status), h.ledger.reservations.length, h.bot.sent.length], [[200, 200], 1, 1]);
  });

  it("a failure after the claim never becomes a repeated delivery", async () => {
    const s = site(harness(answered()), { process: async (_item, claimed) => { claimed(); await delay(5); throw new Error("x"); } });
    assert.equal((await s.call(post(update(5)))).status, 200);
    await s.work[0];
  });

  it("what cannot be processed is accepted and dropped, or Telegram would repeat it", async () => {
    const h = harness(answered()), s = site(h);
    for (const body of ["{broken", "null", "[]", { update_id: 6, edited_message: update(6).message }, { message: update(6).message }, { update_id: "6", message: {} },
      update(6, { text: "x".repeat(MAX_UPDATE_BYTES) })]) assert.equal((await s.call(post(body))).status, 200);
    assert.equal(s.started.length, 0);
    const group = update(7);
    group.message.chat.type = "group";
    assert.equal((await s.call(post(group))).status, 200);
    await Promise.all(s.work);
    assert.deepEqual([h.db.calls.length, h.bot.sent.length], [0, 0], "a group chat never reaches the database");
  });

  it("only the fields the assistant uses go on: no quoted message, file, contact or phone", () => {
    const item = update(8, { text: "Вопрос", reply_to_message: { text: "чужой текст" }, document: { file_id: "d" }, contact: { phone_number: "+70000000000" }, voice: { file_id: "v", duration: 3, file_size: 10, mime_type: "audio/ogg" } });
    assert.deepEqual(workerUpdate({ ...item, extra: 1 }), { update_id: 8, message: { message_id: 8, chat: { id: 4242, type: "private" },
      from: { id: 4242, is_bot: false, first_name: "Сотрудник", last_name: undefined }, text: "Вопрос", voice: { file_id: "v", duration: 3, file_size: 10 } } });
  });

  it("is reachable without an employee's session, and only that exact address", () => {
    const proxy = readFileSync(new URL("../../src/lib/supabase/proxy.ts", import.meta.url), "utf8");
    assert.match(proxy, /pathname === "\/api\/telegram\/webhook"/);
    assert.doesNotMatch(proxy, /startsWith\("\/api/);
  });
});

describe("the bot on the site: the administrator's switch", () => {
  const bot = (info: unknown) => {
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    return { calls, call: async (method: string, payload: Record<string, unknown> = {}) => { calls.push({ method, payload }); if (info instanceof Error) throw info; return method === "getWebhookInfo" ? info : true; } };
  };

  it("takes the public https address only", () => {
    for (const env of [{ APP_ORIGIN: "https://nexus.example.kz" }, { NEXUS_PUBLIC_URL: "https://nexus.example.kz/" }, { VERCEL_PROJECT_PRODUCTION_URL: "nexus.example.kz" },
      { APP_ORIGIN: "http://localhost:3000", VERCEL_PROJECT_PRODUCTION_URL: "nexus.example.kz" }, { APP_ORIGIN: "https://nexus.example.kz", NEXUS_PUBLIC_URL: "https://old.example.kz" }]) assert.equal(webhookUrl(env), SITE);
    for (const value of ["", " ", "http://nexus.example.kz", "https://localhost", "https://localhost:3000", "https://127.0.0.1", "https://a.kz/x", "https://u@a.kz", "a.kz"]) assert.equal(webhookUrl({ APP_ORIGIN: value }), null, value);
    assert.equal(webhookUrl({}), null);
  });

  it("connects with the secret, messages only, without the old questions, and checks the result", async () => {
    const b = bot({ url: SITE, pending_update_count: 0 });
    assert.equal(await connectBot(b, SITE, WORKER), true);
    assert.deepEqual(b.calls[0], { method: "setWebhook", payload: { url: SITE, secret_token: webhookSecret(WORKER), allowed_updates: ["message"], max_connections: 10, drop_pending_updates: true } });
    assert.equal(await connectBot(bot({ url: "" }), SITE, WORKER), false);
    await assert.rejects(connectBot(bot(new Error("x")), SITE, WORKER));
    const off = bot(null);
    await disconnectBot(off);
    assert.deepEqual(off.calls, [{ method: "deleteWebhook", payload: { drop_pending_updates: false } }]);
  });

  it("tells where the bot answers", async () => {
    assert.deepEqual(await botConnection(bot({ url: SITE, pending_update_count: 2, last_error_date: 1_798_000_000, last_error_message: "Wrong response from the webhook: 503" }), SITE),
      { state: "site", waiting: 2, host: "nexus.example.kz", error: { at: "2026-12-23T04:26:40.000Z", text: "Wrong response from the webhook: 503" } });
    assert.deepEqual(await botConnection(bot({ url: "https://old.example.kz/hook" }), SITE), { state: "other", waiting: 0, host: "old.example.kz", error: null });
    assert.deepEqual(await botConnection(bot({ url: SITE }), null), { state: "other", waiting: 0, host: "nexus.example.kz", error: null });
    assert.deepEqual(await botConnection(bot({ url: "" }), SITE), { state: "none" });
    for (const info of [null, {}, new Error("down")]) assert.deepEqual(await botConnection(bot(info), SITE), { state: "unknown" });
  });

  it("the switch needs the right to manage integrations, for both buttons", () => {
    const actions = readFileSync(new URL("../../src/app/assistant/telegram/actions.ts", import.meta.url), "utf8");
    assert.equal(actions.match(/await manageBot\(/g)?.length, 2);
    assert.match(actions, /if \(!can\["integrations\.manage"\] \|\| !config\) return false;/);
  });
});
