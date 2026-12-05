"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { speechChunks } from "@/lib/agent/spoken-answer";

// The answer read aloud (owner decision of 05.12.2026, docs/ai-assistant.md «Ответ голосом»): the computer's own Russian
// voice through the browser (speechSynthesis), and only a voice the computer has itself (localService): the text of
// the answer does not leave the computer, nothing is paid for, nothing is stored. Network voices of Chrome and Edge are
// never used.

export type ReadMode = "voice" | "always" | "never";
export const READ_MODES: Array<[ReadMode, string]> = [["voice", "на голосовые вопросы"], ["always", "всегда"], ["never", "нет"]];
const MODE_KEY = "nexus-assistant-read-aloud";

// The choice is kept in this browser only (a convenience, not a setting of Nexus); without storage (a private window,
// blocked site data) it holds until the page is left. The panel and the assistant's page share it.
let pageMode: ReadMode | null = null;
const modeListeners = new Set<() => void>();
function readMode(): ReadMode {
  if (pageMode) return pageMode;
  try {
    const saved = window.localStorage.getItem(MODE_KEY);
    if (saved === "voice" || saved === "always" || saved === "never") return saved;
  } catch {
    // The default holds.
  }
  return "voice";
}
function subscribeMode(listener: () => void) {
  modeListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => { modeListeners.delete(listener); window.removeEventListener("storage", listener); };
}

/** The employee's choice on this computer; «на голосовые вопросы» until they choose. */
export function useReadMode(): [ReadMode, (mode: ReadMode) => void] {
  const mode = useSyncExternalStore(subscribeMode, readMode, () => "voice" as const);
  const choose = useCallback((next: ReadMode) => {
    try {
      window.localStorage.setItem(MODE_KEY, next);
      pageMode = null;
    } catch {
      pageMode = next;
    }
    modeListeners.forEach(listener => listener());
  }, []);
  return [mode, choose];
}

const canSpeak = () => "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
const noSubscription = () => () => {};

/** A Russian voice of the computer itself: the system's default first, then Russia's Russian. */
export function localRussianVoice(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const russian = voices.filter(voice => voice.localService && /^ru(?:[-_]|$)/i.test(voice.lang));
  return russian.find(voice => voice.default) ?? russian.find(voice => /^ru[-_]RU$/i.test(voice.lang)) ?? russian[0] ?? null;
}

export type Speech = {
  /** The browser can speak at all. */
  supported: boolean;
  /** The computer's Russian voice, once the browser has listed its voices; null when it has none. */
  voice: SpeechSynthesisVoice | null;
  /** The browser has listed its voices (or had a moment to): only then does a missing voice mean there is none. */
  listed: boolean;
  speaking: boolean;
  speak: (text: string) => void;
  stop: () => void;
};

export function useSpeech(): Speech {
  const supported = useSyncExternalStore(noSubscription, canSpeak, () => false);
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null);
  const [listed, setListed] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  // Each reading has its own number: the end of a reading that was stopped never ends the next one.
  const reading = useRef(0);

  useEffect(() => {
    if (!supported) return;
    const synth = window.speechSynthesis;
    const pick = () => {
      const voices = synth.getVoices();
      setVoice(localRussianVoice(voices));
      if (voices.length) setListed(true);
    };
    synth.addEventListener?.("voiceschanged", pick);
    // Browsers list voices late, and a computer without any never says so.
    const first = window.setTimeout(pick, 0);
    const settle = window.setTimeout(() => { pick(); setListed(true); }, 1500);
    return () => {
      window.clearTimeout(first);
      window.clearTimeout(settle);
      synth.removeEventListener?.("voiceschanged", pick);
      if (reading.current) synth.cancel();
    };
  }, [supported]);

  const stop = useCallback(() => {
    if (!supported) return;
    reading.current += 1;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [supported]);

  const speak = useCallback((text: string) => {
    if (!supported || !voice || !text.trim()) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const mine = ++reading.current;
    const chunks = speechChunks(text);
    chunks.forEach((chunk, index) => {
      const utterance = new SpeechSynthesisUtterance(chunk);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      if (index === chunks.length - 1) utterance.onend = () => { if (reading.current === mine) setSpeaking(false); };
      utterance.onerror = () => { if (reading.current === mine) setSpeaking(false); };
      synth.speak(utterance);
    });
    setSpeaking(true);
  }, [supported, voice]);

  // Esc while reading stops the reading, before the panel sees the key (it closes on Esc).
  useEffect(() => {
    if (!speaking) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [speaking, stop]);

  return { supported, voice, listed, speaking, speak, stop };
}

/** Where to get a Russian voice when the computer has none. */
export const NO_VOICE_HINT = "Чтобы слушать ответы, добавьте на компьютер русский голос: Windows — «Параметры → Время и язык → Речь → Добавить голоса»; Mac — «Системные настройки → Универсальный доступ → Устный контент → Системный голос». Затем перезапустите браузер.";
