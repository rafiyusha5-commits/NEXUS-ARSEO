import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { loadAgentConfig, webVoiceEnabled } from "@/lib/agent/config";
import { sessionPermissions } from "@/lib/agent/server/service";
import { createSupabaseSpeechLedger } from "@/lib/agent/server/supabase-ledger";
import { recognizeVoiceQuestion } from "@/lib/agent/voice-question";
import { VOICE_MAX_BYTES } from "@/lib/agent/wav";
import { readBounded, transcribeAudio } from "@/lib/telegram/speech";

export const maxDuration = 30;

const json = (body: Record<string, unknown>, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// The voice question of the web assistant (docs/ai-assistant.md, «Вопрос голосом»): a WAV recording in, the recognized
// text out, for the employee to check and send as an ordinary question. The same checks as a question; the audio is
// read into memory only, sent to OpenAI once and kept nowhere.
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) return json({ ok: false, error: "Недопустимый источник запроса" }, 403);
  if (request.headers.get("content-type") !== "audio/wav") return json({ ok: false, error: "Неверный формат записи" }, 415);
  const length = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(length) || length > VOICE_MAX_BYTES) return json({ ok: false, error: "Запись длиннее 60 секунд" }, 413);
  if (!webVoiceEnabled()) return json({ ok: false, code: "VOICE_DISABLED", error: "Голосовой вопрос выключен" }, 503);
  const config = loadAgentConfig();
  const serverClient = createAdminClient();
  if (!config.enabled || !serverClient) return json({ ok: false, code: "AGENT_DISABLED", error: "Ассистент выключен" }, 503);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return json({ ok: false, error: "Сессия истекла. Войдите снова" }, 401);
  const { data: profile } = await supabase.from("profiles").select("is_active,user_type").eq("id", user.id).maybeSingle();
  if (!profile?.is_active || profile.user_type !== "employee") return json({ ok: false, error: "Нет доступа" }, 403);
  if (!(await sessionPermissions(supabase)(["agent.use"])).has("agent.use")) return json({ ok: false, error: "Нет права пользоваться ассистентом" }, 403);

  let audio: Uint8Array;
  try {
    audio = await readBounded(new Response(request.body), VOICE_MAX_BYTES);
  } catch (error) {
    return (error as Error).message === "VOICE_TOO_LARGE" ? json({ ok: false, error: "Запись длиннее 60 секунд" }, 413)
      : json({ ok: false, error: "Запись не получена. Повторите попытку" }, 400);
  }
  const outcome = await recognizeVoiceQuestion(audio, {
    userId: user.id,
    ledger: createSupabaseSpeechLedger(serverClient),
    transcribe: (bytes, durationSeconds, signal) => transcribeAudio({ bytes, type: "audio/wav", name: "question.wav", durationSeconds }, config.apiKey, signal),
    signal: request.signal,
  });
  return outcome.ok ? json({ ok: true, text: outcome.text }) : json({ ok: false, code: outcome.code, error: outcome.message }, 422);
}
