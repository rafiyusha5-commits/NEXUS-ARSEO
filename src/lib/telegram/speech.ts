import { QuestionPreparationError } from "../agent/runner.ts";
import { errorBody, providerReason } from "../agent/provider-reason.ts";
export const SPEECH_RESERVE_MICROS = 20000;
export const MAX_VOICE_BYTES = 1024 * 1024;
export const TRANSCRIPTION_TIMEOUT_MS = 20_000;
export type Voice = { fileId: string; duration: number; size: number };

export function voiceInput(value: unknown): Voice | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.file_id !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(v.file_id)
    || typeof v.duration !== "number" || !Number.isInteger(v.duration) || v.duration < 1 || v.duration > 60
    || typeof v.file_size !== "number" || !Number.isSafeInteger(v.file_size) || v.file_size < 1 || v.file_size > MAX_VOICE_BYTES) return null;
  return { fileId: v.file_id, duration: v.duration, size: v.file_size };
}

// Verify actual Ogg/Opus duration, not just Telegram's declared duration. No conversion or disk IO.
export function opusDuration(bytes: Uint8Array): number {
  const buffer = Buffer.from(bytes);
  let offset = 0; let serial: number | null = null; let granule = BigInt(0); let preSkip = 0; let ended = false; let incompletePacket = false;
  while (offset < buffer.length) {
    if (offset + 27 > buffer.length || buffer.toString("ascii", offset, offset + 4) !== "OggS" || buffer[offset + 4] !== 0) throw new QuestionPreparationError("VOICE_FORMAT");
    const pageSerial = buffer.readUInt32LE(offset + 14);
    if (serial !== null && serial !== pageSerial) throw new QuestionPreparationError("VOICE_FORMAT");
    serial = pageSerial;
    const segments = buffer[offset + 26];
    const body = offset + 27 + segments;
    if (body > buffer.length) throw new QuestionPreparationError("VOICE_FORMAT");
    incompletePacket = segments > 0 && buffer[body - 1] === 255;
    let bodyLength = 0;
    for (let i = 0; i < segments; i++) bodyLength += buffer[offset + 27 + i];
    if (body + bodyLength > buffer.length) throw new QuestionPreparationError("VOICE_FORMAT");
    if (offset === 0) {
      if (bodyLength < 19 || buffer.toString("ascii", body, body + 8) !== "OpusHead") throw new QuestionPreparationError("VOICE_FORMAT");
      preSkip = buffer.readUInt16LE(body + 10);
    }
    const pageGranule = buffer.readBigUInt64LE(offset + 6);
    if (pageGranule !== BigInt("18446744073709551615")) granule = pageGranule;
    ended = (buffer[offset + 5] & 4) !== 0;
    offset = body + bodyLength;
    if (ended && offset !== buffer.length) throw new QuestionPreparationError("VOICE_FORMAT");
  }
  if (incompletePacket) throw new QuestionPreparationError("VOICE_FORMAT");
  const seconds = Number(granule - BigInt(preSkip)) / 48000;
  // Telegram recordings may have complete Ogg pages without the final EOS flag.
  // Duration still comes from Opus granules at 48 kHz; never trust the metadata alone.
  if (seconds <= 0 || seconds > 60) {
    console.warn("NEXUS_VOICE_DURATION_CHECK", { seconds, ended });
    throw new QuestionPreparationError("VOICE_DURATION");
  }
  return seconds;
}

export async function readBounded(response: Response, max: number): Promise<Uint8Array> {
  if (!response.ok || !response.body) throw new QuestionPreparationError("VOICE_DOWNLOAD");
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const value = await reader.read(); if (value.done) break;
      size += value.value.byteLength;
      if (size > max) { await reader.cancel(); throw new QuestionPreparationError("VOICE_TOO_LARGE"); }
      chunks.push(value.value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}

// The recognition model. gpt-4o-mini-transcribe, used until 05.12.2026, is shut down by OpenAI on 26.02.2027; its named
// replacement is gpt-transcribe (docs/telegram-setup.md). It is billed by the length of the audio, not by tokens, and
// takes the expected languages as a list (`languages`, the OpenAI SDK's TranscriptionCreateParams).
export const SPEECH_MODEL = "gpt-transcribe";
// $0.0045 per minute of audio = 75 micro-dollars per second.
export const SPEECH_USD_MICROS_PER_SECOND = 75;

/** What a recognition cost, from the usage the provider reported; null when it reported none that can be read. */
export function speechCostMicros(usage: unknown): number | null {
  if (!usage || typeof usage !== "object") return null;
  const value = usage as { type?: unknown; seconds?: unknown; input_tokens?: unknown; output_tokens?: unknown };
  const seconds = Number(value.seconds);
  if (value.type === "duration") return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds * SPEECH_USD_MICROS_PER_SECOND) : null;
  // Billed by tokens (the earlier models): audio/text input $1.25/M and text output $5/M.
  const input = Number(value.input_tokens); const output = Number(value.output_tokens);
  if ((value.type === undefined || value.type === "tokens") && Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0) return Math.ceil(input * 1.25 + output * 5);
  return null;
}

export async function transcribeVoice(bytes: Uint8Array, apiKey: string, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<{ text: string; costUsdMicros: number; durationSeconds: number }> {
  const durationSeconds = opusDuration(bytes);
  return transcribeAudio({ bytes, type: "audio/ogg", name: "voice.ogg", durationSeconds }, apiKey, signal, fetcher);
}

// Shared with the voice question of the web assistant (src/lib/agent/voice-question.ts), which sends a WAV recording
// whose length the server has already read from its size (src/lib/agent/wav.ts).
export async function transcribeAudio(audio: { bytes: Uint8Array; type: "audio/ogg" | "audio/wav"; name: string; durationSeconds: number }, apiKey: string, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<{ text: string; costUsdMicros: number; durationSeconds: number }> {
  const { bytes, durationSeconds } = audio;
  const form = new FormData(); form.append("file", new Blob([new Uint8Array(bytes)], { type: audio.type }), audio.name);
  form.append("model", SPEECH_MODEL); form.append("response_format", "json"); form.append("languages[]", "ru");
  form.append("prompt", "Вопрос сотрудника о поставках, загрузке, документах и товарах Nexus ARSEO. Передавайте даты, номера и названия точно.");
  // Until the provider reports usage the cost is unknown and charged at the reservation: a sent
  // audio file may have been billed even if the answer was lost.
  let response: Response;
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(TRANSCRIPTION_TIMEOUT_MS)]);
  try {
    response = await fetcher("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST", redirect: "error", signal: requestSignal, headers: { Authorization: `Bearer ${apiKey}` }, body: form,
    });
  } catch {
    throw new QuestionPreparationError(requestSignal.aborted ? "VOICE_TIMEOUT" : "VOICE_PROVIDER", SPEECH_RESERVE_MICROS);
  }
  // A rejected request (4xx other than 408) is not processed; 408 and 5xx may have been.
  if (!response.ok) {
    // An exhausted credit balance is also a 429: told apart by OpenAI's error code (provider-reason.ts).
    const reason = providerReason(response.status, await errorBody(response));
    console.warn("NEXUS_SPEECH_HTTP", response.status, reason ?? "other");
    throw new QuestionPreparationError(reason === "quota" ? "VOICE_QUOTA" : response.status === 401 || response.status === 403 ? "VOICE_ACCESS" : response.status === 429 ? "VOICE_RATE_LIMIT" : "VOICE_PROVIDER", response.status >= 400 && response.status < 500 && response.status !== 408 ? 0 : SPEECH_RESERVE_MICROS);
  }
  let result: { text?: unknown; usage?: unknown };
  try {
    result = JSON.parse(Buffer.from(await readBounded(response, 32000)).toString("utf8"));
  } catch {
    throw new QuestionPreparationError("VOICE_PROVIDER", SPEECH_RESERVE_MICROS);
  }
  // Missing or unreadable usage is charged conservatively, at the reservation.
  const costUsdMicros = speechCostMicros(result?.usage) ?? SPEECH_RESERVE_MICROS;
  if (typeof result?.text !== "string" || !result.text.trim() || result.text.length > 2000) throw new QuestionPreparationError("VOICE_EMPTY", costUsdMicros);
  return { text: result.text.trim(), costUsdMicros, durationSeconds };
}
