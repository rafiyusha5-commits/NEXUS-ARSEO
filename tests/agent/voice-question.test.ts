import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadAgentConfig, webVoiceEnabled } from "../../src/lib/agent/config.ts";
import { QuestionPreparationError } from "../../src/lib/agent/runner.ts";
import { recognizeVoiceQuestion, type SpeechFinish, type SpeechLedger, type SpeechReservation } from "../../src/lib/agent/voice-question.ts";
import { VOICE_MAX_BYTES, encodeWav, resampleTo16k, wavSeconds } from "../../src/lib/agent/wav.ts";
import { transcribeAudio } from "../../src/lib/telegram/speech.ts";

// The voice question of the web assistant (owner decision of 05.12.2026, docs/ai-assistant.md «Вопрос голосом»).
const tone = (seconds: number) => Float32Array.from({ length: Math.round(seconds * 16_000) }, (_, index) => 0.4 * Math.sin(index / 5));
const USER = "11111111-1111-4111-8111-111111111111";

class Ledger implements SpeechLedger {
  reserved: number[] = [];
  finished: SpeechFinish[] = [];
  private readonly refuse?: string;
  private readonly finishFails: boolean;
  constructor(refuse?: string, finishFails = false) { this.refuse = refuse; this.finishFails = finishFails; }
  async reserve(input: { userId: string; reserveUsdMicros: number }): Promise<SpeechReservation> {
    if (this.refuse) throw new Error(this.refuse);
    assert.equal(input.userId, USER);
    this.reserved.push(input.reserveUsdMicros);
    return { userId: input.userId, runId: "run", finishToken: "token" };
  }
  async finish(_reservation: SpeechReservation, input: SpeechFinish) {
    this.finished.push(input);
    if (this.finishFails) throw new Error("AGENT_LEDGER_ERROR");
  }
}

describe("recording of a voice question", () => {
  it("is 16 kHz mono 16-bit WAV whose length is read from its size", () => {
    const wav = encodeWav(tone(12.5));
    assert.equal(wav.length, 44 + 12.5 * 32_000);
    assert.equal(wavSeconds(wav), 12.5);
    assert.equal(encodeWav(tone(75)).length, VOICE_MAX_BYTES, "cut at a minute");
    assert.equal(encodeWav(Float32Array.from([2, -2, Number.NaN])).length, 50, "out-of-range samples are clipped");
  });

  it("accepts nothing but that exact format", () => {
    const wav = encodeWav(tone(2));
    const altered = (offset: number, value: number, bytes: 2 | 4) => {
      const copy = wav.slice(); const view = new DataView(copy.buffer);
      if (bytes === 2) view.setUint16(offset, value, true); else view.setUint32(offset, value, true);
      return copy;
    };
    for (const [label, bytes] of [
      ["a lower stated rate, to look shorter", altered(24, 8_000, 4)],
      ["a higher stated rate", altered(24, 48_000, 4)],
      ["two channels", altered(22, 2, 2)],
      ["8-bit samples", altered(34, 8, 2)],
      ["a compressed format", altered(20, 85, 2)],
      ["a data size that is not the file's", altered(40, 32_000, 4)],
      ["a RIFF size that is not the file's", altered(4, 100, 4)],
      ["trailing bytes", Uint8Array.from([...wav, 0, 0])],
      ["an Ogg file", new TextEncoder().encode("OggS".padEnd(100, "\0"))],
      ["nothing", new Uint8Array()],
    ] as const) assert.equal(wavSeconds(bytes as Uint8Array), null, label);
  });

  it("is taken down to 16 kHz from what the browser decoded", () => {
    assert.equal(resampleTo16k(new Float32Array(48_000), 48_000).length, 16_000);
    assert.equal(resampleTo16k(new Float32Array(44_100), 44_100).length, 16_000);
    assert.deepEqual([...resampleTo16k(Float32Array.from([0.3, 0.3, 0.3, 0.9, 0.9, 0.9]), 48_000)].map(value => Math.round(value * 10) / 10), [0.3, 0.9]);
    assert.throws(() => resampleTo16k(new Float32Array(4), 0));
  });
});

describe("recognition of a voice question", () => {
  it("reserves, recognizes and closes the run with what the provider charged", async () => {
    const ledger = new Ledger();
    let sent: { seconds: number } | null = null;
    let clock = 1_000;
    const outcome = await recognizeVoiceQuestion(encodeWav(tone(12.34)), { userId: USER, ledger, now: () => (clock += 450),
      transcribe: async (_audio, seconds) => { sent = { seconds }; return { text: "Что с поставкой IMP-2026-0041?", costUsdMicros: 3125 }; } });
    assert.deepEqual(outcome, { ok: true, text: "Что с поставкой IMP-2026-0041?" });
    assert.deepEqual(ledger.reserved, [20_000], "the speech reserve, not a question's");
    assert.equal(sent!.seconds, 12.34);
    assert.deepEqual(ledger.finished, [{ status: "completed", errorCode: null, actualUsdMicros: 3125, durationSeconds: 12.3, ms: 450 }]);
  });

  it("sends nothing and reserves nothing for a recording it cannot measure or that is too short or too long", async () => {
    for (const [audio, code] of [[new TextEncoder().encode("not audio"), "VOICE_FORMAT"], [encodeWav(tone(0.3)), "VOICE_DURATION"]] as const) {
      const ledger = new Ledger();
      const outcome = await recognizeVoiceQuestion(audio, { userId: USER, ledger, transcribe: async () => { throw new Error("must not be called"); } });
      assert.equal(outcome.ok, false);
      assert.equal(!outcome.ok && outcome.code, code);
      assert.deepEqual([ledger.reserved, ledger.finished], [[], []]);
    }
    // Longer than a minute cannot be written by encodeWav; a hand-made one is refused by its size.
    const long = new Uint8Array(44 + 61 * 32_000); long.set(encodeWav(new Float32Array(0)).subarray(0, 44));
    const view = new DataView(long.buffer); view.setUint32(4, long.length - 8, true); view.setUint32(40, long.length - 44, true);
    const outcome = await recognizeVoiceQuestion(long, { userId: USER, ledger: new Ledger(), transcribe: async () => { throw new Error("must not be called"); } });
    assert.equal(!outcome.ok && outcome.code, "VOICE_DURATION");
  });

  it("explains the database's refusals and charges nothing", async () => {
    for (const [refusal, code, text] of [
      ["AGENT_SPEECH_LIMIT", "AGENT_SPEECH_LIMIT", /Распознавания голоса на сегодня закончились/],
      ["AGENT_DAILY_LIMIT", "AGENT_DAILY_LIMIT", /Лимит вопросов на сегодня исчерпан/],
      ["AGENT_MONTHLY_BUDGET", "AGENT_MONTHLY_BUDGET", /Месячный бюджет/],
      ["VOICE_NOT_READY", "VOICE_NOT_READY", /не подготовлен в базе данных/],
      ["something else", "AGENT_LEDGER_ERROR", /Не удалось начать распознавание/],
    ] as const) {
      const outcome = await recognizeVoiceQuestion(encodeWav(tone(2)), { userId: USER, ledger: new Ledger(refusal), transcribe: async () => { throw new Error("must not be called"); } });
      assert.equal(!outcome.ok && outcome.code, code, refusal);
      assert.match(!outcome.ok ? outcome.message : "", text);
    }
  });

  it("closes a failed recognition with what it may have cost", async () => {
    for (const [error, cost, code] of [
      [new QuestionPreparationError("VOICE_EMPTY", 300), 300, "VOICE_EMPTY"],
      [new QuestionPreparationError("VOICE_RATE_LIMIT", 0), 0, "VOICE_RATE_LIMIT"],
      [new Error("socket hang up"), 20_000, "VOICE_PROVIDER"],
    ] as const) {
      const ledger = new Ledger();
      const outcome = await recognizeVoiceQuestion(encodeWav(tone(3)), { userId: USER, ledger, transcribe: async () => { throw error; } });
      assert.equal(!outcome.ok && outcome.code, code);
      assert.equal(ledger.finished.length, 1);
      assert.deepEqual([ledger.finished[0].status, ledger.finished[0].errorCode, ledger.finished[0].actualUsdMicros], ["failed", "AGENT_SPEECH_ERROR", cost]);
    }
  });

  it("still gives the text when closing the run fails", async () => {
    const outcome = await recognizeVoiceQuestion(encodeWav(tone(2)), { userId: USER, ledger: new Ledger(undefined, true), transcribe: async () => ({ text: "Остатки", costUsdMicros: 10 }) });
    assert.deepEqual(outcome, { ok: true, text: "Остатки" });
  });

  it("sends the recording to the same model as Telegram voice, as WAV in Russian", async () => {
    let form: FormData | null = null;
    const fetcher = (async (_url: string, options?: RequestInit) => {
      form = options?.body as FormData;
      return new Response(JSON.stringify({ text: " Где машина? ", usage: { input_tokens: 100, output_tokens: 10 } }), { status: 200 });
    }) as typeof fetch;
    const result = await transcribeAudio({ bytes: encodeWav(tone(2)), type: "audio/wav", name: "question.wav", durationSeconds: 2 }, "secret", new AbortController().signal, fetcher);
    assert.deepEqual(result, { text: "Где машина?", costUsdMicros: 175, durationSeconds: 2 });
    const file = form!.get("file") as File;
    assert.deepEqual([file.type, file.name, form!.get("model"), form!.getAll("languages[]"), form!.get("language")], ["audio/wav", "question.wav", "gpt-transcribe", ["ru"], null]);
  });

  it("is off until the owner turns it on, and only with the assistant on", () => {
    const on = { AGENT_ENABLED: "true", AGENT_ACKNOWLEDGE_DATA_TRANSFER: "true", OPENAI_API_KEY: "test", AGENT_MODEL: "gpt-test",
      AGENT_PRICE_INPUT_USD_PER_MTOK: "1", AGENT_PRICE_OUTPUT_USD_PER_MTOK: "2", SUPABASE_SECRET_KEY: "test" };
    assert.equal(loadAgentConfig(on).enabled, true, "the fixture is an assistant that is on");
    assert.equal(webVoiceEnabled(on), false);
    assert.equal(webVoiceEnabled({ ...on, AGENT_WEB_VOICE_ENABLED: "true" }), true);
    assert.equal(webVoiceEnabled({ ...on, AGENT_ENABLED: "false", AGENT_WEB_VOICE_ENABLED: "true" }), false);
  });
});
