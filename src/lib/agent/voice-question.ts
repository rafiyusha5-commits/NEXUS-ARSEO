// The voice question of the web assistant (owner decision of 05.12.2026, docs/ai-assistant.md «Вопрос голосом»): a
// recording becomes text the employee checks and sends as an ordinary question. The recognition is an accounting run
// of its own (agent_reserve_speech, 202612050600): reserved before the audio leaves Nexus, closed with what the
// provider charged, never a question of the day. The audio is kept in memory only; nothing of it is stored.
import { QuestionPreparationError, errorText } from "./runner.ts";
import { SPEECH_MODEL, SPEECH_RESERVE_MICROS } from "../telegram/speech.ts";
import { VOICE_MAX_SECONDS, VOICE_MIN_SECONDS, wavSeconds } from "./wav.ts";
import { VOICE_QUOTA_TEXT } from "./provider-reason.ts";

export { SPEECH_MODEL, SPEECH_RESERVE_MICROS };

export type SpeechReservation = { userId: string; runId: string; finishToken: string };
export type SpeechFinish = { status: "completed" | "failed"; errorCode: "AGENT_SPEECH_ERROR" | null; actualUsdMicros: number; durationSeconds: number; ms: number };
export interface SpeechLedger {
  reserve(input: { userId: string; reserveUsdMicros: number }): Promise<SpeechReservation>;
  finish(reservation: SpeechReservation, input: SpeechFinish): Promise<void>;
}

export type VoiceOutcome = { ok: true; text: string } | { ok: false; code: string; message: string };

const LEDGER_CODES = new Set(["AGENT_FORBIDDEN", "AGENT_DAILY_LIMIT", "AGENT_SPEECH_LIMIT", "AGENT_MONTHLY_BUDGET", "AGENT_RUN_BUDGET_EXCEEDED", "VOICE_NOT_READY"]);

export const VOICE_TEXT: Record<string, string> = {
  VOICE_FORMAT: "Запись не удалось прочитать. Запишите вопрос ещё раз.",
  VOICE_DURATION: `Запись должна длиться от полсекунды до ${VOICE_MAX_SECONDS} секунд.`,
  VOICE_ACCESS: "Распознавание голоса недоступно: проверьте доступ ключа к аудио в настройках OpenAI.",
  VOICE_RATE_LIMIT: "Сервис распознавания ограничил запросы. Попробуйте позже.",
  VOICE_QUOTA: VOICE_QUOTA_TEXT,
  VOICE_TIMEOUT: "Сервис распознавания не ответил вовремя. Запишите вопрос ещё раз.",
  VOICE_EMPTY: "В записи не удалось разобрать слова. Запишите вопрос ещё раз.",
  VOICE_PROVIDER: "Не удалось распознать голос. Запишите вопрос ещё раз или напишите его текстом.",
  VOICE_NOT_READY: "Голосовой вопрос пока не подготовлен в базе данных. Напишите вопрос текстом.",
  AGENT_SPEECH_LIMIT: "Распознавания голоса на сегодня закончились. Напишите вопрос текстом.",
  AGENT_LEDGER_ERROR: "Не удалось начать распознавание. Повторите попытку.",
};

const voiceText = (code: string) => VOICE_TEXT[code] ?? errorText(code);

/** Checks the recording, reserves, transcribes and closes the recognition. Never throws. */
export async function recognizeVoiceQuestion(audio: Uint8Array, deps: {
  userId: string;
  ledger: SpeechLedger;
  transcribe: (audio: Uint8Array, durationSeconds: number, signal: AbortSignal) => Promise<{ text: string; costUsdMicros: number }>;
  signal?: AbortSignal;
  now?: () => number;
}): Promise<VoiceOutcome> {
  const fail = (code: string): VoiceOutcome => ({ ok: false, code, message: voiceText(code) });
  // Read from the size of uncompressed audio: what is sent, and so what it costs, is known before anything is reserved.
  const seconds = wavSeconds(audio);
  if (seconds === null) return fail("VOICE_FORMAT");
  if (seconds < VOICE_MIN_SECONDS || seconds > VOICE_MAX_SECONDS) return fail("VOICE_DURATION");

  let reservation: SpeechReservation;
  try {
    reservation = await deps.ledger.reserve({ userId: deps.userId, reserveUsdMicros: SPEECH_RESERVE_MICROS });
  } catch (error) {
    return fail(error instanceof Error && LEDGER_CODES.has(error.message) ? error.message : "AGENT_LEDGER_ERROR");
  }

  const now = deps.now ?? Date.now;
  const started = now();
  const close = async (input: Omit<SpeechFinish, "durationSeconds" | "ms">) => {
    try {
      // One decimal and at most 60 seconds: what the database accepts in the trace (agent_clean_tools).
      await deps.ledger.finish(reservation, { ...input, durationSeconds: Math.min(VOICE_MAX_SECONDS, Math.round(seconds * 10) / 10), ms: Math.min(Math.max(Math.round(now() - started), 0), 120_000) });
    } catch {
      // As for a question: after the reservation's lifetime the database charges the whole reservation as an estimate.
    }
  };
  try {
    const result = await deps.transcribe(audio, seconds, deps.signal ?? new AbortController().signal);
    await close({ status: "completed", errorCode: null, actualUsdMicros: result.costUsdMicros });
    return { ok: true, text: result.text };
  } catch (error) {
    // A sent recording may have been billed even if the answer was lost: charged at the reservation unless known.
    const known = error instanceof QuestionPreparationError;
    await close({ status: "failed", errorCode: "AGENT_SPEECH_ERROR", actualUsdMicros: known ? error.costUsdMicros : SPEECH_RESERVE_MICROS });
    const reason = known && error.message in VOICE_TEXT ? error.message : "VOICE_PROVIDER";
    console.warn("NEXUS_WEB_VOICE_FAILURE", reason);
    return fail(reason);
  }
}
