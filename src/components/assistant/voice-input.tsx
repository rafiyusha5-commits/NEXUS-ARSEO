"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { VOICE_MAX_SECONDS, VOICE_MIN_SECONDS, VOICE_SAMPLE_RATE, WAV_HEADER_BYTES, encodeWav, resampleTo16k } from "@/lib/agent/wav";

export const VOICE_SHORTCUT = "Ctrl + Shift + /";
export const isVoiceShortcut = (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.code === "Slash";
export type VoiceHandle = { toggle: () => void; cancel: () => void };

type Phase = "idle" | "starting" | "recording" | "recognizing";
type Session = { stream: MediaStream | null; recorder: MediaRecorder | null; timer: number | null; dropped: boolean };

const end = (session: Session) => {
  if (session.timer !== null) window.clearInterval(session.timer);
  session.timer = null;
  session.stream?.getTracks().forEach(track => track.stop());
};

const MICROPHONE_ERROR: Record<string, string> = {
  NotAllowedError: "Браузер не дал доступ к микрофону. Разрешите микрофон для Nexus (значок слева от адреса страницы) и попробуйте ещё раз.",
  SecurityError: "Браузер не дал доступ к микрофону. Разрешите микрофон для Nexus (значок слева от адреса страницы) и попробуйте ещё раз.",
  NotFoundError: "Микрофон не найден. Подключите микрофон или напишите вопрос текстом.",
  NotReadableError: "Микрофон занят другой программой или недоступен. Закройте её или напишите вопрос текстом.",
};

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

// 16 kHz mono from what the browser recorded (webm/ogg with Opus, mp4 with AAC — whatever MediaRecorder writes):
// decoded by the browser itself, at 16 kHz where it can, so the server gets the one format it accepts (src/lib/agent/wav.ts).
async function toWav(recording: Blob): Promise<Uint8Array> {
  let context: OfflineAudioContext;
  try {
    context = new OfflineAudioContext(1, 1, VOICE_SAMPLE_RATE);
  } catch {
    context = new OfflineAudioContext(1, 1, 48_000);
  }
  const decoded = await context.decodeAudioData(await recording.arrayBuffer());
  const mono = new Float32Array(decoded.length);
  for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
    const data = decoded.getChannelData(channel);
    for (let index = 0; index < data.length; index++) mono[index] += data[index] / decoded.numberOfChannels;
  }
  return encodeWav(resampleTo16k(mono, decoded.sampleRate));
}

// The voice question (owner decision of 05.12.2026, docs/ai-assistant.md «Вопрос голосом»): the button or Ctrl + Shift + /
// starts a recording of up to a minute, «Готово» or the same keys finish it, Esc or «Отмена» drop it. The recording
// goes to /api/assistant/speech; the text comes back for the employee to check in the question field, and nothing is
// sent to the assistant until they do. Nothing is recorded before the employee starts, and the microphone is released
// as soon as the recording ends.
export function VoiceInput({ ref, disabled, active = true, shortcut = false, onShortcut, onStart, onText, onError }: {
  ref?: Ref<VoiceHandle>;
  disabled: boolean;
  /** False while the panel holding it is closed: a recording in progress is dropped. */
  active?: boolean;
  /** Listen to Ctrl + Shift + / on the whole page (one listener per page). */
  shortcut?: boolean;
  onShortcut?: () => void;
  /** A recording is about to start (the assistant stops reading aloud, so the microphone does not hear it). */
  onStart?: () => void;
  onText: (text: string) => void;
  onError: (message: string | null) => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  // The recording in progress. Each has its own microphone, recorder and timer, so one that ends late (the recorder
  // reports its end after the click) never touches the next.
  const session = useRef<Session | null>(null);
  // The phase as handlers see it at once (key presses can come faster than renders).
  const phaseRef = useRef<Phase>("idle");
  const go = useCallback((next: Phase) => { phaseRef.current = next; setPhase(next); }, []);

  const recognize = useCallback(async (recording: Blob) => {
    go("recognizing");
    try {
      let wav: Uint8Array;
      try {
        wav = await toWav(recording);
      } catch {
        onError("Запись не удалось обработать. Запишите вопрос ещё раз.");
        return;
      }
      if ((wav.length - WAV_HEADER_BYTES) / (VOICE_SAMPLE_RATE * 2) < VOICE_MIN_SECONDS) {
        onError("Запись слишком короткая. Нажмите «Голосом», скажите вопрос и нажмите «Готово».");
        return;
      }
      const response = await fetch("/api/assistant/speech", { method: "POST", headers: { "Content-Type": "audio/wav" }, body: new Blob([wav as BlobPart], { type: "audio/wav" }) });
      const body = await response.json().catch(() => null) as { ok?: boolean; text?: string; error?: string } | null;
      if (!response.ok || !body?.ok || typeof body.text !== "string") onError(body?.error ?? "Распознавание недоступно. Напишите вопрос текстом.");
      else onText(body.text);
    } catch {
      onError("Сервер не ответил. Запишите вопрос ещё раз или напишите его текстом.");
    } finally {
      go("idle");
    }
  }, [go, onError, onText]);

  // «Готово», the keys again, or a minute: the recorder hands over the recording, which then goes to be recognized.
  const stop = useCallback(() => {
    const current = session.current;
    if (phaseRef.current !== "recording" || !current?.recorder || current.recorder.state === "inactive") return;
    current.recorder.stop();
  }, []);

  // Esc, «Отмена», the panel closing: nothing is sent, and the microphone goes off at once.
  const drop = useCallback(() => {
    const current = session.current;
    if (!current) return false;
    current.dropped = true;
    session.current = null;
    if (current.recorder && current.recorder.state !== "inactive") current.recorder.stop();
    end(current);
    return true;
  }, []);
  const cancel = useCallback(() => {
    if (phaseRef.current !== "recording" && phaseRef.current !== "starting") return;
    drop();
    go("idle");
  }, [drop, go]);

  const start = useCallback(async () => {
    if (phaseRef.current !== "idle" || disabled) return;
    onError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      onError("Этот браузер не умеет записывать звук. Напишите вопрос текстом.");
      return;
    }
    onStart?.();
    const current: Session = { stream: null, recorder: null, timer: null, dropped: false };
    session.current = current;
    go("starting");
    try {
      current.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (error) {
      if (session.current !== current) return;
      session.current = null;
      go("idle");
      onError(MICROPHONE_ERROR[(error as Error)?.name] ?? "Микрофон недоступен. Напишите вопрос текстом.");
      return;
    }
    // Dropped while the browser was asking for the microphone.
    if (current.dropped || session.current !== current) { end(current); return; }
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(current.stream);
    current.recorder = recorder;
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      end(current);
      if (current.dropped) return;
      if (session.current === current) session.current = null;
      void recognize(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
    };
    const started = Date.now();
    setSeconds(0);
    current.timer = window.setInterval(() => {
      const elapsed = (Date.now() - started) / 1000;
      setSeconds(elapsed);
      // A minute at most: what the server accepts (VOICE_MAX_SECONDS), finished for the employee.
      if (elapsed >= VOICE_MAX_SECONDS) stop();
    }, 250);
    recorder.start();
    go("recording");
  }, [disabled, go, onError, onStart, recognize, stop]);

  const toggle = useCallback(() => {
    if (phaseRef.current === "idle") void start();
    else if (phaseRef.current === "recording") stop();
  }, [start, stop]);

  useImperativeHandle(ref, () => ({ toggle, cancel }), [toggle, cancel]);

  useEffect(() => {
    if (!shortcut) return;
    const onKey = (event: KeyboardEvent) => {
      if (!isVoiceShortcut(event)) return;
      event.preventDefault();
      if (disabled && phaseRef.current === "idle") return;
      onShortcut?.();
      toggle();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [shortcut, disabled, onShortcut, toggle]);

  // Esc while recording drops the recording, before anything else on the page sees the key (the panels close on Esc).
  useEffect(() => {
    if (phase !== "recording" && phase !== "starting") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [phase, cancel]);

  useEffect(() => { if (!active) cancel(); }, [active, cancel]);

  // The buttons swap while recording: «Готово» takes the focus, and the focus the swap lost comes back to «Голосом»
  // (the recognized text moves it to the question field instead), so Esc and Tab keep working in the panel.
  const startButton = useRef<HTMLButtonElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (phase === "recording") doneButton.current?.focus({ preventScroll: true });
    else if (phase === "idle" && (!document.activeElement || document.activeElement === document.body)) startButton.current?.focus({ preventScroll: true });
  }, [phase]);
  useEffect(() => () => { drop(); }, [drop]);

  if (phase === "recording") return <span className="assistant-voice assistant-voice-recording">
    <span role="status" className="sr-only">Идёт запись вопроса. «Готово» закончит её, Esc отменит.</span>
    <span className="assistant-voice-live" aria-hidden="true"><span className="assistant-voice-dot"/>Идёт запись {clock(seconds)} из {clock(VOICE_MAX_SECONDS)}</span>
    <button ref={doneButton} type="button" className="primary" onClick={stop}>Готово</button>
    <button type="button" className="ghost" onClick={cancel}>Отмена</button>
  </span>;
  return <span className="assistant-voice">
    <button ref={startButton} type="button" className="ghost assistant-voice-start" onClick={() => void start()} disabled={disabled || phase !== "idle"}
      title={`Вопрос голосом (${VOICE_SHORTCUT})`} aria-keyshortcuts="Control+Shift+Slash">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>
      </svg>
      {phase === "starting" ? "Включаю микрофон…" : phase === "recognizing" ? "Распознаю…" : "Голосом"}
    </button>
    {phase === "recognizing" && <span role="status" className="sr-only">Распознаю запись</span>}
  </span>;
}
