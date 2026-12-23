/** Spoken replies (device TTS by default: expo-speech, hi-IN / en-IN). Works with no server keys. */
import * as Speech from "expo-speech";
import type { Lang } from "@saathi/shared";

let speakingId: string | null = null;
const listeners = new Set<(id: string | null) => void>();
const emit = () => listeners.forEach((l) => l(speakingId));
export function onSpeaking(l: (id: string | null) => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Strip symbols that TTS reads awkwardly; keep ₹ amounts readable. */
function clean(t: string) {
  return t.replace(/[▤✓✗•·]/g, " ").replace(/\s+/g, " ").trim().slice(0, 3500);
}

export async function speak(text: string, lang: Lang, id = "any") {
  if (!text) return;
  await Speech.stop();
  speakingId = id;
  emit();
  Speech.speak(clean(text), {
    language: lang === "hi" || /[\u0900-\u097F]/.test(text) ? "hi-IN" : "en-IN",
    rate: lang === "hi" ? 0.95 : 1.0,
    onDone: () => {
      if (speakingId === id) speakingId = null;
      emit();
    },
    onStopped: () => {
      if (speakingId === id) speakingId = null;
      emit();
    },
    onError: () => {
      speakingId = null;
      emit();
    },
  });
}

export async function stopSpeaking() {
  speakingId = null;
  emit();
  await Speech.stop();
}
