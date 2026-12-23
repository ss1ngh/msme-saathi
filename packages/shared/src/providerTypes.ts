import type { Lang } from "./types";

/** Raw bytes. On the server this is a Node Buffer (a Uint8Array subclass). */
export type Bytes = Uint8Array;

export interface LlmOpts {
  /** "router" = fast classification; "answer" = grounded generation / vision */
  tier?: "router" | "answer";
  maxTokens?: number;
  /** Per-call timeout; defaults to the provider's configured timeout. */
  timeoutMs?: number;
}

export interface LLM {
  provider: string; // anthropic | azure_openai | openai_compatible
  model(tier: "router" | "answer"): string;
  region: string;
  json<T>(prompt: string, opts?: LlmOpts): Promise<T>;
  text(prompt: string, opts?: LlmOpts): Promise<string>;
  vision<T>(prompt: string, image: Bytes, mime: string, opts?: LlmOpts): Promise<T>;
}

export interface STT {
  provider: string;
  model: string;
  transcribe(audio: Bytes, mime: string, lang: Lang): Promise<string>;
}

export interface TTS {
  provider: string;
  speak(text: string, lang: Lang): Promise<{ audio: Bytes; mime: string }>;
}

export interface OcrResult {
  type: string; // kyc | udyam | bank | itr | gstc | cashflow | other
  legible: boolean;
  confidence: number;
  name?: string;
  period?: string;
  last4?: string;
  /** Extra type-specific details (e.g. industry, enterprise_type). Masked again before storage. */
  fields?: Record<string, string>;
}

export interface OCR {
  provider: string;
  read(image: Bytes, mime: string): Promise<OcrResult>;
}

/** Pull the first JSON object out of a model reply (tolerates code fences and preamble). */
export function parseJsonLoose<T>(s: string): T {
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("No JSON object in model output");
  return JSON.parse(s.slice(start, end + 1)) as T;
}
