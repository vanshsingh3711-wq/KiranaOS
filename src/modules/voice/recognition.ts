"use client";

/**
 * Client-side Speech Recognition (Push-to-Talk) & Speech Synthesis (TTS) module.
 * Never runs continuous background recording or stores raw customer audio.
 */

export type VoiceLocaleOption = "hi-IN" | "en-IN" | "mr-IN" | "hinglish";

export const VOICE_LOCALES: ReadonlyArray<{
  code: VoiceLocaleOption;
  label: string;
  bcp47: string;
  sample: string;
}> = [
  { code: "hinglish", label: "Hinglish", bcp47: "en-IN", sample: "Do ten wale chips add karo" },
  { code: "hi-IN", label: "हिन्दी (Hindi)", bcp47: "hi-IN", sample: "आज कितनी सेल हुई?" },
  { code: "en-IN", label: "English (India)", bcp47: "en-IN", sample: "Rahul paid 200 cash" },
  { code: "mr-IN", label: "मराठी (Marathi)", bcp47: "mr-IN", sample: "राहुल ने २०० रुपये दिले" },
];

export const MIN_SPEECH_CONFIDENCE = 0.55;

export interface SpeechCaptureResult {
  transcript: string;
  confidence: number | null;
  lowConfidence: boolean;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0?: SpeechRecognitionAlternativeLike;
  length: number;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function resolveBcp47Tag(locale: VoiceLocaleOption): string {
  return VOICE_LOCALES.find((l) => l.code === locale)?.bcp47 ?? "en-IN";
}

export function startPushToTalkCapture(params: {
  locale: VoiceLocaleOption;
  onInterim?: (text: string) => void;
  onFinal: (result: SpeechCaptureResult) => void;
  onError: (friendlyMessage: string) => void;
  onEnd?: () => void;
}): { stop: () => void; abort: () => void } | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    params.onError(
      "Browser microphone speech recognition is unavailable here. Use Chrome/Edge or type the voice command directly.",
    );
    return null;
  }

  const recognition = new Ctor();
  recognition.lang = resolveBcp47Tag(params.locale);
  recognition.continuous = false; // Strict Push-to-Talk; never continuous background capture
  recognition.interimResults = true;
  recognition.maxAlternatives = 3;

  let finalized = false;

  recognition.onresult = (ev) => {
    let interimText = "";
    let finalText = "";
    let finalConf: number | null = null;

    for (let i = 0; i < ev.results.length; i++) {
      const res = ev.results[i];
      const top = res?.[0];
      if (!top) continue;
      if (res.isFinal) {
        finalText += (finalText ? " " : "") + top.transcript.trim();
        if (typeof top.confidence === "number" && top.confidence > 0) {
          finalConf = top.confidence;
        }
      } else {
        interimText += (interimText ? " " : "") + top.transcript.trim();
      }
    }

    if (interimText && params.onInterim) {
      params.onInterim(interimText);
    }

    if (finalText && !finalized) {
      finalized = true;
      const lowConfidence = finalConf !== null && finalConf < MIN_SPEECH_CONFIDENCE;
      params.onFinal({
        transcript: finalText,
        confidence: finalConf,
        lowConfidence,
      });
    }
  };

  recognition.onerror = (ev) => {
    if (ev.error === "aborted") return;
    const msg =
      ev.error === "not-allowed"
        ? "Microphone permission denied. Allow microphone access or type your command."
        : ev.error === "no-speech"
          ? "No clear speech detected (background noise or silence). Please repeat clearly."
          : ev.error === "network"
            ? "Voice mic blocked in this browser (Brave blocks speech servers — use Chrome/Edge to speak, or type below)."
            : `Speech capture error (${ev.error}). Try repeating or type manually.`;
    params.onError(msg);
  };

  recognition.onend = () => {
    params.onEnd?.();
  };

  recognition.start();
  return {
    stop: () => recognition.stop(),
    abort: () => recognition.abort(),
  };
}

export function speakVoiceResponse(text: string, locale: VoiceLocaleOption): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window) || !text.trim()) {
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = resolveBcp47Tag(locale);
    utterance.rate = 1.02;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore browser TTS unavailability
  }
}

export function stopSpeaking(): void {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}
