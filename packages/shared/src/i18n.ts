import ui from "../data/ui.json";
import type { Bi, Lang, Profile, Txt } from "./types";

export const T = ui.strings;
export const OPT = ui.options as Record<"stage" | "sector" | "udyam" | "turn" | "goal", Record<string, Bi>>;
export const DOCS = ui.documents as Record<string, Bi>;
export const PERSONAS = ui.personas as Record<string, Profile & { lang: Lang }>;

/** Pick the user's language from a bilingual object (or pass a plain string through). */
export function tx(o: Txt | null | undefined, lang: Lang): string {
  if (o == null) return "";
  if (typeof o === "string") return o;
  return o[lang] || o.en;
}

export function bi(en: string, hi: string): Bi {
  return { en, hi };
}

/** ₹ amount in Indian style: 500000 → "₹5 lakh" / "₹5 लाख". */
export function lakh(n: number, lang: Lang): string {
  if (n >= 100000) return "₹" + n / 100000 + (lang === "hi" ? " लाख" : " lakh");
  return "₹" + n.toLocaleString("en-IN");
}

export function inr(n: number): string {
  return "₹" + Math.round(n).toLocaleString("en-IN");
}

const HINGLISH_WORDS = /\b(hai|hain|mujhe|mera|meri|mere|kya|kaise|kaun|chahiye|nahi|nahin|karna|karni|lena|leni|kitna|kitni|kahan|se|ka|ki|ke|ko|aur|bhi|hoga|milega|batao|bataiye|dukaan|paisa|paise)\b/gi;
/** Hindi written in Latin letters (Hinglish), e.g. "mujhe loan chahiye" (heuristic; the server confirms with the LLM). */
export function looksHinglish(text: string): boolean {
  if (/[\u0900-\u097F]/.test(text)) return false;
  return (text.match(HINGLISH_WORDS) || []).length >= 2;
}

/** Question language without an LLM: Devanagari/Urdu script or Hinglish → hi, otherwise en. */
export function detectLangLocal(q: string): Lang {
  if (/[\u0900-\u097F\u0600-\u06FF]/.test(q) || looksHinglish(q)) return "hi";
  return "en";
}

/** Reply language follows the question's language (not the app setting). Kept for older call sites. */
export function replyLang(q: string, _uiLang?: Lang, _channel?: string): Lang {
  return detectLangLocal(q);
}
