/**
 * Hindi ⇄ English translation and Hindi transliteration with the configured LLM (temperature 0, cached by text).
 * Never throws: on rate limits (HTTP 429) or any error it returns null and callers show only the original.
 */
import { looksHinglish as looksHinglishLocal, parseJsonLoose, type Lang } from "@saathi/shared";
import { getLLM } from "../providers/llm";

const DEVANAGARI = /[\u0900-\u097F]/;
const ARABIC = /[\u0600-\u06FF]/;
const cache = new Map<string, string>();
const MAX_CACHE = 2000;

export const looksHinglish = looksHinglishLocal;
export const hasArabic = (t: string) => ARABIC.test(t);
export const hasDevanagari = (t: string) => DEVANAGARI.test(t);

/**
 * Translation is a small helper call, not chat: when the app LLM is off (LLM_PROVIDER=none, rules engine only)
 * reuse the separately configured extraction provider (e.g. FINANCIAL_LLM_PROVIDER=openai_compatible) so
 * counsellor messages and STT still get their other language.
 */
function getTranslateLLM() {
  return getLLM() ?? getLLM("financial");
}

async function ask(key: string, prompt: string): Promise<string | null> {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const llm = getTranslateLLM();
  if (!llm) return null;
  try {
    const out = (await llm.text(prompt, { tier: "router", maxTokens: 600 })).trim().replace(/^["“]|["”]$/g, "");
    if (!out) return null;
    if (cache.size > MAX_CACHE) cache.clear();
    cache.set(key, out);
    return out;
  } catch {
    return null; // 429 / timeout / no key: skip the second language silently
  }
}

/** Translate to `to`; returns the text unchanged if it is already in that language. */
export async function translate(text: string, to: Lang): Promise<string | null> {
  const t = (text || "").trim();
  if (!t) return "";
  const isHi = DEVANAGARI.test(t) || ARABIC.test(t) || looksHinglish(t);
  if (to === "hi" && DEVANAGARI.test(t)) return t;
  if (to === "en" && !isHi) return t;
  const prompt =
    to === "hi"
      ? `Translate into simple, natural spoken Hindi in Devanagari script. Keep numbers, ₹ amounts, case IDs and scheme names (Mudra, CGTMSE, GST, Udyam, GeM, ONDC) exactly. Output only the translation.\n\n${t}`
      : `Translate into simple Indian English. Keep numbers, ₹ amounts, case IDs and scheme names exactly. Output only the translation.\n\n${t}`;
  return ask(`${to}\u0000${t}`, prompt);
}

/** Urdu-script or Latin-letter Hindi → Devanagari (same words, no translation). */
export async function toDevanagari(text: string): Promise<string | null> {
  const t = (text || "").trim();
  if (!t || DEVANAGARI.test(t)) return t;
  return ask(
    `dev\u0000${t}`,
    `This is Hindi speech transcribed in Urdu script or Latin letters. Rewrite the same words in Hindi Devanagari script. Do not translate or add anything; keep English words like loan, GST, bank as they are in Devanagari or Latin. Output only the text.\n\n${t}`,
  );
}

export interface Detected {
  lang: Lang;
  /** Hindi in Devanagari, or English exactly as spoken/typed. */
  text: string;
  how: "devanagari" | "urdu→devanagari" | "hinglish→devanagari" | "english" | "heuristic";
}

/**
 * Language of a question or transcript. Devanagari → hi. Urdu script → hi (one LLM call converts it).
 * Latin letters → one LLM call decides English vs Hinglish and, for Hinglish, returns Devanagari.
 * Without an LLM (or on 429) falls back to a keyword heuristic and keeps the text as is.
 */
export async function detectLang(raw: string): Promise<Detected> {
  const t = (raw || "").trim();
  if (!t || DEVANAGARI.test(t)) return { lang: "hi", text: t, how: "devanagari" };
  if (ARABIC.test(t)) {
    const dev = await toDevanagari(t);
    return { lang: "hi", text: dev || t, how: dev ? "urdu→devanagari" : "heuristic" };
  }
  const key = `det\u0000${t}`;
  const hit = cache.get(key);
  let out = hit;
  if (out === undefined) {
    const llm = getTranslateLLM();
    if (llm) {
      try {
        out = (await llm.text(
          `Is this text English, or Hindi written in Latin letters (Hinglish)? Reply only with JSON: {"lang":"en"} for English, or {"lang":"hinglish","devanagari":"<the same words in Hindi Devanagari script, not translated>"}.\n\n${t}`,
          { tier: "router", maxTokens: 400 },
        )).trim();
        cache.set(key, out);
      } catch {
        out = undefined;
      }
    }
  }
  if (out) {
    try {
      const j = parseJsonLoose(out) as { lang?: string; devanagari?: string };
      if (j.lang === "hinglish" && j.devanagari && DEVANAGARI.test(j.devanagari)) return { lang: "hi", text: j.devanagari.trim(), how: "hinglish→devanagari" };
      if (j.lang === "en") return { lang: "en", text: t, how: "english" };
    } catch {
      /* fall through */
    }
  }
  return { lang: looksHinglishLocal(t) ? "hi" : "en", text: t, how: "heuristic" };
}
