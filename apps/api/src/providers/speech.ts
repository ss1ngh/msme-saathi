/**
 * Speech providers (S1). Speech-to-text always runs on the server, so the app needs no native speech module.
 *   STT_PROVIDER = bhashini | azure | openai_compatible_whisper
 *   TTS_PROVIDER = device (default: expo-speech on the phone) | bhashini | azure
 * The app records m4a/AAC (expo-audio). Bhashini and Azure short-audio want 16 kHz mono WAV, so we transcode with
 * the bundled ffmpeg binary; Whisper-compatible servers take m4a as is.
 */
import { spawn } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import type { Bytes, Lang, STT, TTS } from "@saathi/shared";
import { env } from "../env";

const TIMEOUT = 15_000;

/** m4a/aac/webm → 16 kHz mono 16-bit WAV via ffmpeg (stdin → stdout). */
export async function toWav16k(audio: Bytes): Promise<Buffer> {
  if (!ffmpegPath) throw new Error("ffmpeg binary not available");
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath as unknown as string, ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-ac", "1", "-ar", "16000", "-f", "wav", "pipe:1"]);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const t = setTimeout(() => p.kill("SIGKILL"), TIMEOUT);
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => err.push(d));
    p.on("error", reject);
    p.on("close", (code) => {
      clearTimeout(t);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error("ffmpeg failed: " + Buffer.concat(err).toString().slice(0, 200)));
    });
    p.stdin.on("error", () => {});
    p.stdin.end(Buffer.from(audio));
  });
}

/* ---------------- Bhashini (ULCA pipeline, Government of India) ---------------- */
type BhashiniCfg = { callbackUrl: string; authName: string; authValue: string; serviceId: string };
const bhashiniCache = new Map<string, { cfg: BhashiniCfg; at: number }>();

async function bhashiniConfig(task: "asr" | "tts", lang: Lang): Promise<BhashiniCfg> {
  const key = task + ":" + lang;
  const hit = bhashiniCache.get(key);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.cfg;
  const r = await fetch("https://meity-auth.ulcacontrib.org/ulca/apis/v0/model/getModelsPipeline", {
    method: "POST",
    headers: { "content-type": "application/json", userID: env("BHASHINI_USER_ID"), ulcaApiKey: env("BHASHINI_ULCA_API_KEY") },
    body: JSON.stringify({
      pipelineTasks: [{ taskType: task, config: { language: { sourceLanguage: lang } } }],
      pipelineRequestConfig: { pipelineId: env("BHASHINI_PIPELINE_ID", "64392f96daac500b55c543cd") },
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!r.ok) throw new Error("Bhashini config HTTP " + r.status);
  const j = await r.json();
  const ep = j.pipelineInferenceAPIEndPoint;
  const cfg: BhashiniCfg = {
    callbackUrl: ep.callbackUrl,
    authName: ep.inferenceApiKey.name,
    authValue: ep.inferenceApiKey.value,
    serviceId: j.pipelineResponseConfig[0].config[0].serviceId,
  };
  bhashiniCache.set(key, { cfg, at: Date.now() });
  return cfg;
}

class BhashiniSTT implements STT {
  provider = "bhashini";
  model = "Bhashini ASR (ULCA)";
  async transcribe(audio: Bytes, _mime: string, lang: Lang) {
    const wav = await toWav16k(audio);
    const c = await bhashiniConfig("asr", lang);
    const r = await fetch(c.callbackUrl, {
      method: "POST",
      headers: { "content-type": "application/json", [c.authName]: c.authValue },
      body: JSON.stringify({
        pipelineTasks: [{ taskType: "asr", config: { language: { sourceLanguage: lang }, serviceId: c.serviceId, audioFormat: "wav", samplingRate: 16000 } }],
        inputData: { audio: [{ audioContent: wav.toString("base64") }] },
      }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!r.ok) throw new Error("Bhashini ASR HTTP " + r.status);
    const j = await r.json();
    return String(j.pipelineResponse?.[0]?.output?.[0]?.source || "");
  }
}

class BhashiniTTS implements TTS {
  provider = "bhashini";
  async speak(text: string, lang: Lang) {
    const c = await bhashiniConfig("tts", lang);
    const r = await fetch(c.callbackUrl, {
      method: "POST",
      headers: { "content-type": "application/json", [c.authName]: c.authValue },
      body: JSON.stringify({
        pipelineTasks: [{ taskType: "tts", config: { language: { sourceLanguage: lang }, serviceId: c.serviceId, gender: "female" } }],
        inputData: { input: [{ source: text }] },
      }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!r.ok) throw new Error("Bhashini TTS HTTP " + r.status);
    const j = await r.json();
    return { audio: Buffer.from(j.pipelineResponse?.[0]?.audio?.[0]?.audioContent || "", "base64"), mime: "audio/wav" };
  }
}

/* ---------------- Azure AI Speech (Central India by default) ---------------- */
class AzureSTT implements STT {
  provider = "azure";
  model = "Azure AI Speech (short audio)";
  async transcribe(audio: Bytes, _mime: string, lang: Lang) {
    const wav = await toWav16k(audio);
    const region = env("AZURE_SPEECH_REGION", "centralindia");
    const r = await fetch(
      `https://${region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=${lang === "hi" ? "hi-IN" : "en-IN"}`,
      {
        method: "POST",
        headers: { "Ocp-Apim-Subscription-Key": env("AZURE_SPEECH_KEY"), "Content-Type": "audio/wav; codecs=audio/pcm; samplerate=16000" },
        body: new Uint8Array(wav),
        signal: AbortSignal.timeout(TIMEOUT),
      },
    );
    if (!r.ok) throw new Error("Azure STT HTTP " + r.status);
    const j = await r.json();
    return String(j.DisplayText || "");
  }
}

function xmlEsc(s: string) {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
}

class AzureTTS implements TTS {
  provider = "azure";
  async speak(text: string, lang: Lang) {
    const region = env("AZURE_SPEECH_REGION", "centralindia");
    const voice = lang === "hi" ? "hi-IN-SwaraNeural" : "en-IN-NeerjaNeural";
    const ssml = `<speak version="1.0" xml:lang="${lang === "hi" ? "hi-IN" : "en-IN"}"><voice name="${voice}">${xmlEsc(text)}</voice></speak>`;
    const r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": env("AZURE_SPEECH_KEY"),
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-16khz-128kbitrate-mono-mp3",
        "User-Agent": "msme-saathi",
      },
      body: ssml,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!r.ok) throw new Error("Azure TTS HTTP " + r.status);
    return { audio: Buffer.from(await r.arrayBuffer()), mime: "audio/mpeg" };
  }
}

/* ---------------- OpenAI-compatible Whisper (/audio/transcriptions) ----------------
 * Covers a self-hosted Whisper in an Indian data centre (faster-whisper-server, vLLM, whisper.cpp server)
 * or Azure OpenAI Whisper in Central India.                                                                 */
/** Whisper often hallucinates short stock phrases ("You", "Thank you") on silent audio. */
const HALLUCINATIONS = new Set([
  "you",
  "thank you",
  "thanks",
  "thank you very much",
  "bye",
  "goodbye",
  "okay",
  "ok",
  "hmm",
  "mm",
]);

export function sanitizeTranscript(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const normalized = trimmed
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized || HALLUCINATIONS.has(normalized)) return "";
  return trimmed;
}

class WhisperSTT implements STT {
  provider = "openai_compatible_whisper";
  model = env("WHISPER_MODEL", "whisper-large-v3");
  async transcribe(audio: Bytes, mime: string, lang: Lang): Promise<string> {
    const pinned = lang === "hi" ? "hi" : undefined;
    const text = sanitizeTranscript(await this.call(audio, mime, this.model, pinned));
    // Hindi speech is sometimes auto-detected as Urdu and returned in Urdu script; retry pinned to Hindi.
    if (lang !== "hi" && /[\u0600-\u06FF]/.test(text)) {
      const hiText = sanitizeTranscript(await this.call(audio, mime, this.model, "hi"));
      if (hiText && !/[\u0600-\u06FF]/.test(hiText)) return hiText;
    }
    return text;
  }
  private async call(audio: Bytes, mime: string, model: string, language?: string): Promise<string> {
    const fd = new FormData();
    const ext = /wav/.test(mime) ? "wav" : /webm/.test(mime) ? "webm" : /mpeg|mp3/.test(mime) ? "mp3" : "m4a";
    fd.append("file", new Blob([new Uint8Array(audio)], { type: mime || "audio/m4a" }), "speech." + ext);
    fd.append("model", model);
    fd.append("temperature", "0");
    fd.append("response_format", "json");
    if (language) fd.append("language", language);
    const headers: Record<string, string> = {};
    if (env("WHISPER_API_KEY")) headers.authorization = "Bearer " + env("WHISPER_API_KEY");
    const r = await fetch(`${env("WHISPER_BASE_URL").replace(/\/$/, "")}/audio/transcriptions`, { method: "POST", headers, body: fd, signal: AbortSignal.timeout(TIMEOUT) });
    if (!r.ok) throw new Error("Whisper HTTP " + r.status);
    const j = (await r.json()) as { text?: string };
    return String(j.text || "").trim();
  }
}

/** Null when the configured provider has no credentials: the app then says voice is unavailable and offers typing. */
export function getSTT(): STT | null {
  const p = env("STT_PROVIDER", "bhashini");
  if (p === "bhashini" && env("BHASHINI_USER_ID") && env("BHASHINI_ULCA_API_KEY")) return new BhashiniSTT();
  if (p === "azure" && env("AZURE_SPEECH_KEY")) return new AzureSTT();
  if (p === "openai_compatible_whisper" && env("WHISPER_BASE_URL")) return new WhisperSTT();
  return null;
}

export function getTTS(): TTS | null {
  const p = env("TTS_PROVIDER", "device");
  if (p === "bhashini" && env("BHASHINI_USER_ID") && env("BHASHINI_ULCA_API_KEY")) return new BhashiniTTS();
  if (p === "azure" && env("AZURE_SPEECH_KEY")) return new AzureTTS();
  return null;
}

export function speechStatus() {
  const stt = getSTT();
  const tts = getTTS();
  const sttReq = env("STT_PROVIDER", "bhashini");
  return {
    stt_requested: sttReq,
    stt_active: stt ? stt.provider : "unavailable",
    stt_model: stt ? stt.model : null,
    stt_region: !stt ? null : stt.provider === "azure" ? "Azure " + env("AZURE_SPEECH_REGION", "centralindia") : stt.provider === "bhashini" ? "Bhashini (Government of India)" : env("WHISPER_REGION_NOTE", "Self-hosted (set WHISPER_REGION_NOTE)"),
    tts_requested: env("TTS_PROVIDER", "device"),
    tts_active: tts ? tts.provider : "device",
    tts_note: tts ? null : "Spoken on the phone (expo-speech, hi-IN / en-IN); no server call",
  };
}
