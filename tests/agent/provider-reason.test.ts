import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PROVIDER_REASON_TEXT, errorBody, providerReason } from "../../src/lib/agent/provider-reason.ts";
import { OpenAiProvider } from "../../src/lib/agent/providers/openai.ts";
import { runAgent, type RunnerDeps } from "../../src/lib/agent/runner.ts";
import { ProviderError } from "../../src/lib/agent/types.ts";
import { transcribeVoice } from "../../src/lib/telegram/speech.ts";
import { ALL_PERMISSIONS, FakeLedger, ScriptedProvider, TEST_LIMITS, TEST_PRICING, USER_ID, fakeData, permissionsOf } from "./fakes.ts";
import { ANSWER_JSON_SCHEMA } from "../../src/lib/agent/facts.ts";

// OpenAI's answer when the organization has no credit left (seen 05.12.2026), and the older form of the same.
const NO_CREDIT = JSON.stringify({ error: { code: "credit_balance_exhausted", message: "You have no credits remaining. Add credits at https://platform.openai.com/…", param: null, type: "insufficient_quota" } });
const OLD_QUOTA = JSON.stringify({ error: { code: "insufficient_quota", message: "You exceeded your current quota", type: "insufficient_quota" } });

describe("why OpenAI refused a request", () => {
  it("tells an exhausted balance from a rate limit, a rejected key and a missing model", () => {
    assert.equal(providerReason(429, NO_CREDIT), "quota");
    assert.equal(providerReason(429, OLD_QUOTA), "quota");
    assert.equal(providerReason(429, JSON.stringify({ error: { code: "rate_limit_exceeded", type: "requests" } })), "rate_limit");
    assert.equal(providerReason(429, "not json"), "rate_limit");
    assert.equal(providerReason(401, JSON.stringify({ error: { code: "invalid_api_key" } })), "access");
    assert.equal(providerReason(403, ""), "access");
    assert.equal(providerReason(404, JSON.stringify({ error: { code: "model_not_found" } })), "model");
    assert.equal(providerReason(404, ""), undefined);
    assert.equal(providerReason(500, NO_CREDIT.replace("credit_balance_exhausted", "server_error").replace("insufficient_quota", "server")), undefined);
    assert.equal(providerReason(400, JSON.stringify({ error: { code: 42, type: null } })), undefined);
  });

  it("reads an error body without failing", async () => {
    assert.equal(await errorBody(new Response("x".repeat(10_000))), "x".repeat(8192));
    const broken = new Response("x"); await broken.text();
    assert.equal(await errorBody(broken), "");
  });

  it("the model provider keeps the stored code and adds the reason, never the body", async () => {
    const warnings: unknown[][] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => { warnings.push(args); };
    try {
      const fetcher = (async () => new Response(NO_CREDIT, { status: 429 })) as typeof fetch;
      const provider = new OpenAiProvider({ apiKey: "sk-test-0000", model: "gpt-5.6-terra", baseUrl: "https://api.openai.com/v1" }, fetcher);
      await assert.rejects(provider.complete({ messages: [{ role: "user", content: "q" }], tools: [], answerSchema: ANSWER_JSON_SCHEMA, maxOutputTokens: 100, signal: new AbortController().signal }),
        (error: unknown) => error instanceof ProviderError && error.code === "AGENT_PROVIDER_ERROR" && error.reason === "quota" && error.usageKnown);
    } finally {
      console.warn = warn;
    }
    assert.deepEqual(warnings, [["NEXUS_AGENT_PROVIDER_HTTP", 429, "quota"]]);
  });

  it("the employee is told to top up OpenAI, the question is returned and the run is stored as before", async () => {
    const ledger = new FakeLedger();
    const deps = { channel: "telegram", userId: USER_ID, ledger, data: fakeData(), permissions: permissionsOf(ALL_PERMISSIONS), limits: TEST_LIMITS, pricing: TEST_PRICING,
      provider: new ScriptedProvider([new ProviderError("AGENT_PROVIDER_ERROR", undefined, true, "quota")]) } as unknown as RunnerDeps;
    const outcome = await runAgent("Где поставки?", deps);
    assert.ok(!outcome.ok);
    assert.equal(outcome.code, "AGENT_PROVIDER_ERROR");
    assert.equal(outcome.message, PROVIDER_REASON_TEXT.quota);
    assert.match(outcome.message, /пополнить баланс OpenAI/);
    assert.equal(outcome.refunded, true);
    assert.equal(ledger.finished[0].errorCode, "AGENT_PROVIDER_ERROR");
    const plain = await runAgent("Где поставки?", { ...deps, ledger: new FakeLedger(), provider: new ScriptedProvider([new ProviderError("AGENT_PROVIDER_ERROR")]) } as unknown as RunnerDeps);
    assert.ok(!plain.ok && plain.message === "Сервис модели недоступен. Вопрос не засчитан, повторите позже.");
  });

  it("a voice message is not recognized when the balance is exhausted, and says why", async () => {
    const ogg = Buffer.concat([(() => { const h = Buffer.alloc(47); h.write("OggS"); h[26] = 1; h[27] = 19; h.write("OpusHead", 28); h[36] = 1; h[37] = 1; return h; })(),
      (() => { const e = Buffer.alloc(29); e.write("OggS"); e[5] = 4; e.writeBigUInt64LE(BigInt(5 * 48000), 6); e[26] = 1; e[27] = 1; return e; })()]);
    const warn = console.warn;
    console.warn = () => {};
    try {
      const quota = (async () => new Response(NO_CREDIT, { status: 429 })) as typeof fetch;
      await assert.rejects(transcribeVoice(ogg, "secret", new AbortController().signal, quota), { message: "VOICE_QUOTA", costUsdMicros: 0 });
      const limited = (async () => new Response("{}", { status: 429 })) as typeof fetch;
      await assert.rejects(transcribeVoice(ogg, "secret", new AbortController().signal, limited), { message: "VOICE_RATE_LIMIT", costUsdMicros: 0 });
    } finally {
      console.warn = warn;
    }
  });
});
