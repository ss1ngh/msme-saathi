/**
 * Chat actions. Online: the server pipeline (LLM router + guardrails). Offline or server down: the same rules router
 * and cards run on the phone (packages/shared), so compliance / credit / market / setup still work.
 */
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { fetch as expoFetch } from "expo/fetch";
import {
  DOCS,
  derivePlan,
  handle,
  kbFromJson,
  detectLangLocal,
  srcRef,
  tx,
  type Card,
  type DocKey,
  type DocsState,
  type JourneyFlags,
  type Lang,
} from "@saathi/shared";
import { api, ApiError, baseUrl, enqueue, ensureSession, flushQueue, uploadMultipart } from "./api";
import { C } from "./copy";
import { speak } from "./speech";
import { success } from "./haptics";
import { addCounsellorMsg, addMsg, get, removeMsg, set, uid, updateCounsellorMsg, updateMsg, type Msg, type UploadFile } from "./store";

const kb = kbFromJson();
const L = () => get().lang;
const t = (o: { en: string; hi: string }) => tx(o, L());

interface ChatResponse {
  lang?: Lang;
  spoken_bi?: { hi: string; en: string };
  user_text?: { hi: string; en: string };
  intent: string;
  decision: string;
  decision_detail: string;
  confidence: number;
  cards: Card[];
  sources: ReturnType<typeof srcRef>[];
  spoken: string;
  case_id: string | null;
  docs: DocsState;
  trace: { latency_ms: number; router: string };
}

function flagsFromCards(cards: Card[]): JourneyFlags {
  const f: JourneyFlags = {};
  for (const c of cards) {
    if (c.type === "compliance") f.compliance = true;
    if (c.type === "credit") f.credit = true;
    if (c.type === "market") f.market = true;
    if (c.type === "setup") f.setup = true;
  }
  return f;
}

/** Sampled satisfaction prompt (D16): once per journey per phone. */
export function maybeAskRating(journey: string) {
  const s = get();
  if (s.rated[journey]) return;
  set((x) => ({ rated: { ...x.rated, [journey]: true } }));
  setTimeout(() => addMsg({ role: "bot", rating: { journey } }), 900);
}

export async function rate(msgId: string, journey: string, value: number) {
  updateMsg(msgId, { rating: { journey, value } });
  enqueue({ kind: "feedback", rating: value, journey, lang: L() });
}

/** Send a user message (typed, spoken or tapped). */
export async function send(q: string, channel: "text" | "voice" = "text", given: { q_hi?: string; q_en?: string; spoken_lang?: Lang } = {}) {
  q = q.trim();
  if (!q) return;
  const s = get();
  set({ lastVoice: channel === "voice" });

  if (s.busy) return;

  const qLang: Lang = given.spoken_lang || detectLangLocal(q);
  const isHiQ = qLang === "hi";
  const altNow = (isHiQ ? given.q_en : given.q_hi) || undefined;
  const userId = addMsg({ role: "user", text: q, channel, alt: altNow && altNow !== q ? altNow : undefined });
  const typingId = addMsg({ role: "system", text: "__typing__" });
  set({ busy: true });
  try {
    await flushQueue();
    await ensureSession();
    const r = await api<ChatResponse>("/v1/chat", { body: { q, q_hi: given.q_hi, q_en: given.q_en, spoken_lang: given.spoken_lang, lang: L(), channel }, timeout: 20_000 });
    const alt = r.user_text ? (isHiQ ? r.user_text.en : r.user_text.hi) : "";
    if (alt && alt !== q) updateMsg(userId, { alt });
    removeMsg(typingId);
    const bi = r.spoken_bi && (r.spoken_bi.hi || r.spoken_bi.en) ? r.spoken_bi : undefined;
    addMsg({ role: "bot", cards: r.cards, sources: r.sources, spoken: r.spoken, spokenBi: bi, lang: r.lang || qLang, reveal: true });
    set((x) => ({ docs: { ...x.docs, ...r.docs }, flags: { ...x.flags, ...flagsFromCards(r.cards) }, ...(r.case_id ? { caseId: r.case_id, caseStatus: x.caseId === r.case_id ? x.caseStatus : "open" } : {}) }));
    afterCards(r.cards);
  } catch (e) {
    removeMsg(typingId);
    answerLocally(q, channel, e);
  } finally {
    set({ busy: false });
  }
}

/** Send a message in the separate live counsellor chat. Never touches the Saathi transcript. */
export async function sendCounsellor(q: string, channel: "text" | "voice" = "text") {
  q = q.trim();
  if (!q) return;
  const s = get();
  if (!s.caseId || s.caseStatus !== "in_progress") return;
  const id = addCounsellorMsg({ role: "user", text: q, channel });
  try {
    await ensureSession();
    const m = await api<{ id: string }>(`/v1/cases/${s.caseId}/messages`, { body: { text: q } });
    set((x) => ({ seenCaseMsgs: [...x.seenCaseMsgs, m.id] }));
  } catch {
    updateCounsellorMsg(id, { text: q + "  ⚠︎" });
  }
}

/** Offline / server failure: run the rules pipeline on the phone. */
function answerLocally(q: string, channel: "text" | "voice", _e: unknown): string {
  const s = get();
  const profile = s.profile || { name: "", stage: "existing", sector: "retail", district: "", udyam: "no", turn: "lt20", goal: "500000" };
  // handle() is async but with llm=null it resolves synchronously enough; we still await via then.
  let spoken = "";
  const lang = detectLangLocal(q);
  handle({ q, lang, channel, profile, docs: s.docs }, { kb, llm: null }).then((r) => {
    if (r.action === "create_case") {
      enqueue({ kind: "case", question: q, lang: s.lang });
      addMsg({ role: "bot", text: t(C.offlineHandoff), offline: true, spoken: t(C.offlineHandoff), reveal: true });
      return;
    }
    const sources = r.kbIds.filter((k) => kb[k]).map((k) => srcRef(kb, k));
    addMsg({ role: "bot", cards: r.cards, sources, spoken: r.spoken, spokenBi: r.spokenBi || undefined, lang, offline: true, reveal: true });
    set((x) => ({ flags: { ...x.flags, ...flagsFromCards(r.cards) } }));
    afterCards(r.cards);
  });
  return spoken;
}

function afterCards(cards: Card[]) {
  if (cards.some((c) => c.type === "setup")) maybeAskRating("setup");
  if (cards.some((c) => c.type === "compliance")) maybeAskRating("compliance");
}

/** Create (or reuse) a counsellor case. Used by the gate card's "Yes, connect" and the referral tile. */
export async function openCase(question: string, channel = "tap", fromQueue = false) {
  try {
    await ensureSession();
    const r = await api<{ case_id: string; card: Card }>("/v1/cases", { body: { question, lang: L(), channel } });
    const hi = `${C.referralCreated.hi}. ${C.caseId.hi} ${r.case_id}.`;
    const en = `${C.referralCreated.en}. ${C.caseId.en} ${r.case_id}.`;
    addMsg({ role: "bot", cards: [r.card], spoken: L() === "hi" ? hi : en, spokenBi: { hi, en } });
    set((x) =>
      x.caseId === r.case_id
        ? { caseClosedBy: x.caseClosedBy, counsellorMinimized: x.counsellorMinimized }
        : { caseId: r.case_id, caseStatus: "open", caseClosedBy: null, counsellorMinimized: false, counsellorMessages: [], seenCaseMsgs: [] },
    );
    success();
  } catch (e) {
    if (fromQueue) throw e;
    if (e instanceof ApiError && e.offline) {
      enqueue({ kind: "case", question, lang: L() });
      addMsg({ role: "bot", text: t(C.offlineHandoff), offline: true });
    } else addMsg({ role: "bot", text: t(C.error) });
  }
}

/* ---------------- live case: SSE with polling fallback ---------------- */
type CaseSnap = { id: string; status: string; counsellor: string | null; closed_by?: string | null; owner: { name: string }; messages: { id: string; sender: string; text: string }[] };

function applyCase(c: CaseSnap) {
  const s = get();
  if (c.id !== s.caseId) return;
  const who = c.counsellor || c.owner?.name || t(C.counsellor);
  const hasCounsellorReply = (c.messages || []).some((m) => m.sender === "counsellor") || s.counsellorMessages.some((m) => m.role === "counsellor");
  if (c.status === "in_progress" && s.caseStatus !== "in_progress" && hasCounsellorReply) {
    addCounsellorMsg({ role: "system", text: t(C.picked).replace("{n}", who) });
    success();
  }
  if (c.status === "resolved" && s.caseStatus !== "resolved") {
    addCounsellorMsg({ role: "system", text: t(C.closed) });
    maybeAskRating("counsellor");
  }
  if (c.status === "closed" && s.caseStatus !== "closed") maybeAskRating("counsellor");
  for (const m of c.messages || []) applyCaseMsg({ ...m, counsellor: who });
  set({ caseStatus: c.status, counsellor: who, ...(c.status === "closed" ? { caseClosedBy: c.closed_by === "counsellor" ? "counsellor" : "user" } : {}) });
}

function applyCaseMsg(m: { id: string; sender: string; text: string; counsellor?: string | null }) {
  const s = get();
  if (s.seenCaseMsgs.includes(m.id)) return;
  set((x) => ({ seenCaseMsgs: [...x.seenCaseMsgs, m.id] }));
  if (m.sender === "user") {
    addCounsellorMsg({ id: m.id, role: "user", text: m.text, channel: "text" });
    return;
  }
  if (m.sender !== "counsellor") return;
  const hiText = /[\u0900-\u097F]/.test(m.text);
  const id = addCounsellorMsg({ role: "counsellor", text: m.text, counsellor: m.counsellor || s.counsellor || t(C.counsellor), spoken: m.text, lang: hiText ? "hi" : "en", spokenBi: hiText ? { hi: m.text, en: "" } : { hi: "", en: m.text } });
  ensureCounsellorTranslation(id, m.text, hiText ? "hi" : "en");
}

const translating = new Set<string>();
const translationRetries = new Map<string, ReturnType<typeof setTimeout>>();
const translationAttempts = new Map<string, number>();
const RETRY_DELAYS = [3000, 10000, 30000, 60000, 120000];

/** Retry a failed/empty translation with backoff; a later success updates the bubble and TTS chips. */
function scheduleTranslationRetry(id: string, text: string, sourceLang: Lang) {
  if (translationRetries.has(id)) return;
  const n = translationAttempts.get(id) || 0;
  if (n >= RETRY_DELAYS.length) return;
  translationAttempts.set(id, n + 1);
  const timer = setTimeout(() => {
    translationRetries.delete(id);
    ensureCounsellorTranslation(id, text, sourceLang);
  }, RETRY_DELAYS[n]);
  translationRetries.set(id, timer);
}

/** Fetch the other language for a counsellor message (also repairs older persisted messages). */
export function ensureCounsellorTranslation(id: string, text: string, sourceLang: Lang = /[\u0900-\u097F]/.test(text) ? "hi" : "en") {
  const msg = get().counsellorMessages.find((m) => m.id === id);
  if (!msg || !text.trim()) return;
  const expected = sourceLang === "hi" ? (msg.alt ? { hi: text, en: msg.alt } : null) : msg.alt ? { hi: msg.alt, en: text } : null;
  if (msg.alt) {
    if (expected && (!msg.spokenBi?.hi || !msg.spokenBi?.en)) updateCounsellorMsg(id, { spokenBi: expected });
    const timer = translationRetries.get(id);
    if (timer) {
      clearTimeout(timer);
      translationRetries.delete(id);
    }
    translationAttempts.delete(id);
    return;
  }
  if (translating.has(id) || translationRetries.has(id)) return;
  translating.add(id);
  const to: Lang = sourceLang === "hi" ? "en" : "hi";
  api<{ text: string | null }>("/v1/translate", { body: { text, to }, timeout: 10_000 })
    .then((tr) => {
      const alt = (tr.text || "").trim();
      if (!alt) {
        scheduleTranslationRetry(id, text, sourceLang);
        return;
      }
      translationAttempts.delete(id);
      if (alt === text) return;
      updateCounsellorMsg(id, { alt, spokenBi: sourceLang === "hi" ? { hi: text, en: alt } : { hi: alt, en: text } });
    })
    .catch(() => scheduleTranslationRetry(id, text, sourceLang))
    .finally(() => translating.delete(id));
}

/** Translate every persisted counsellor message that is still missing a language (e.g. after hydrate). */
export function backfillCounsellorTranslations() {
  for (const m of get().counsellorMessages) {
    if (m.role !== "counsellor" || !m.text?.trim()) continue;
    const sourceLang: Lang = m.lang ?? (/[\u0900-\u097F]/.test(m.text) ? "hi" : "en");
    if (!m.alt || !m.spokenBi?.hi || !m.spokenBi?.en) ensureCounsellorTranslation(m.id, m.text, sourceLang);
  }
}

let watching: { id: string; stop: () => void } | null = null;

/** Subscribe to the current case until it closes. Safe to call repeatedly. */
export function watchCase() {
  const s = get();
  const terminal = s.caseStatus === "resolved" || s.caseStatus === "closed";
  if (!s.caseId || terminal) {
    watching?.stop();
    watching = null;
    return;
  }
  if (watching?.id === s.caseId) return;
  watching?.stop();
  const id = s.caseId;
  let stopped = false;
  let ctl: AbortController | null = null;
  let pollT: ReturnType<typeof setTimeout> | null = null;

  const poll = async () => {
    if (stopped) return;
    try {
      applyCase(await api<CaseSnap>(`/v1/cases/${id}`, { timeout: 6000 }));
    } catch {}
    if (!stopped && get().caseStatus !== "resolved" && get().caseStatus !== "closed") pollT = setTimeout(poll, 4000);
  };

  const stream = async () => {
    let failures = 0;
    while (!stopped && get().caseStatus !== "resolved" && get().caseStatus !== "closed") {
      try {
        await ensureSession();
        ctl = new AbortController();
        const res = await expoFetch(`${baseUrl()}/v1/cases/${id}/stream`, { headers: { authorization: `Bearer ${get().token}`, accept: "text/event-stream" }, signal: ctl.signal });
        if (!res.ok || !res.body) throw new Error("stream " + res.status);
        failures = 0;
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done || stopped) break;
          buf += dec.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const ev = /^event: (.*)$/m.exec(block)?.[1];
            const data = /^data: (.*)$/m.exec(block)?.[1];
            if (!data) continue;
            try {
              const j = JSON.parse(data);
              if (ev === "case") applyCase(j);
              if (ev === "message") applyCaseMsg(j);
            } catch {}
          }
        }
      } catch {
        if (stopped) return;
        failures++;
        if (failures >= 2) {
          // Streaming unavailable on this network: fall back to polling.
          poll();
          return;
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  };
  stream();
  watching = {
    id,
    stop: () => {
      stopped = true;
      ctl?.abort();
      if (pollT) clearTimeout(pollT);
    },
  };
}

/** User closes the counsellor chat for both sides. */
export async function closeCase(): Promise<boolean> {
  const s = get();
  if (!s.caseId || s.caseStatus === "closed") return true;
  try {
    await ensureSession();
    const c = await api<CaseSnap>(`/v1/cases/${s.caseId}/close`, { method: "POST" });
    applyCase(c);
    return true;
  } catch {
    return false;
  }
}

/* ---------------- documents ---------------- */
export type PickedFile = UploadFile;

export async function uploadDocument(f: PickedFile, retryId?: string) {
  const s = get();
  const existing = retryId ? s.messages.find((m) => m.id === retryId) : undefined;
  const expect: DocKey | null | undefined = retryId ? existing?.upload?.expect : s.expectDoc;
  if (!retryId) set({ expectDoc: null });
  const bubble = retryId
    ? (updateMsg(retryId, { progress: 0, uploadFailed: false }), retryId)
    : addMsg({ role: "user", image: f.isImage ? f.uri : undefined, fileName: f.isImage ? undefined : f.name, progress: 0, text: f.size ? `${Math.round(f.size / 1024)} KB` : undefined, upload: { uri: f.uri, name: f.name, type: f.type, isImage: f.isImage, size: f.size, expect: expect || undefined } });
  const typing = addMsg({ role: "system", text: "__reading__" });
  try {
    await ensureSession();
    const fields: Record<string, string> = { lang: s.lang };
    if (expect) fields.type = expect;
    const r = await uploadMultipart<{ status: string; cards: Card[]; docs: DocsState; type: string; document_id: string }>("/v1/documents", f, fields, (p) => updateMsg(bubble, { progress: p }));
    updateMsg(bubble, { progress: undefined, uploadFailed: false });
    removeMsg(typing);
    set((x) => ({ docs: { ...x.docs, ...r.docs } }));
    const cards = r.cards;
    const spoken = cards[0]?.type === "doc_result" ? t(cards[0].text) : t(C.whichDoc);
    addMsg({ role: "bot", cards, spoken, spokenBi: cards[0]?.type === "doc_result" ? { hi: tx(cards[0].text, "hi"), en: tx(cards[0].text, "en") } : { hi: C.whichDoc.hi, en: C.whichDoc.en } });
    if (r.status === "recognised") {
      success();
      set((x) => ({ flags: { ...x.flags, credit: true } }));
    }
  } catch (e) {
    removeMsg(typing);
    if (e instanceof ApiError && e.offline) {
      updateMsg(bubble, { progress: undefined, uploadFailed: true });
      addMsg({ role: "bot", text: t(C.uploadFailed) });
    } else {
      updateMsg(bubble, { progress: undefined, uploadFailed: false });
      if (e instanceof ApiError && e.status === 415) addMsg({ role: "bot", text: t({ en: e.message, hi: "कृपया फ़ोटो (JPEG/PNG) या PDF भेजें।" }) });
      else if (e instanceof ApiError && e.status === 413) addMsg({ role: "bot", text: t({ en: "File is larger than 10 MB. Please send a smaller PDF or a photo.", hi: "फ़ाइल 10 MB से बड़ी है। छोटी PDF या फ़ोटो भेजें।" }) });
      else addMsg({ role: "bot", text: t(C.uploadFailed) + (e instanceof ApiError && e.status ? ` (${e.status} ${e.code})` : "") });
    }
  }
}

/** Restart an interrupted/failed upload from the file bubble's retry icon. */
export function retryUpload(msgId: string) {
  const m = get().messages.find((x) => x.id === msgId);
  const u = m?.upload;
  if (!u || m?.progress != null) return;
  const { uri, name, type, isImage, size } = u;
  uploadDocument({ uri, name, type, isImage, size }, msgId);
}

export async function tagDocument(msgId: string, uploadId: string, type: DocKey) {
  updateMsg(msgId, { resolved: true });
  try {
    const r = await api<{ status: string; cards: Card[]; docs: DocsState }>(`/v1/documents/${uploadId}`, { method: "PATCH", body: { type, lang: L() } });
    set((x) => ({ docs: { ...x.docs, ...r.docs } }));
    addMsg({ role: "bot", cards: r.cards, spoken: r.cards[0]?.type === "doc_result" ? t(r.cards[0].text) : "" });
    if (r.status === "recognised") success();
  } catch {
    addMsg({ role: "bot", text: t(C.uploadFailed) });
  }
}

/* ---------------- cash-flow template ---------------- */
export async function submitCashflow(msgId: string, sales: number, expenses: number) {
  updateMsg(msgId, { done: true });
  const surplus = sales - expenses;
  set((x) => ({ cash: { sales, expenses, surplus }, docs: { ...x.docs, cashflow: true } }));
  try {
    await ensureSession();
    const r = await api<{ text: string; docs: DocsState }>("/v1/cashflow", { body: { sales, expenses, lang: L() } });
    set((x) => ({ docs: { ...x.docs, ...r.docs } }));
    addMsg({ role: "bot", text: r.text, spoken: r.text, reveal: true });
  } catch {
    const txt = L() === "hi" ? `नकदी-प्रवाह बन गया: हर महीने बचत ₹${surplus.toLocaleString("en-IN")}।` : `Cash-flow prepared: monthly surplus ₹${surplus.toLocaleString("en-IN")}.`;
    addMsg({ role: "bot", text: txt, offline: true });
  }
  success();
}

export function openCashflowForm() {
  addMsg({ role: "bot", cards: [{ type: "cashflow_form" }] });
}

/* ---------------- readiness pack ---------------- */
export async function downloadPack(): Promise<boolean> {
  const lang = L();
  const working = addMsg({ role: "system", text: "__pack__" });
  try {
    await ensureSession();
    const name = `${(get().profile?.name || "MSME").replace(/[^A-Za-z0-9]/g, "") || "MSME"}_Credit_Readiness_Pack.pdf`;
    const dest = new File(Paths.cache, name);
    if (dest.exists) dest.delete();
    const task = File.createDownloadTask(`${baseUrl()}/v1/pack.pdf?lang=${lang}`, dest, { headers: { authorization: `Bearer ${get().token}` } });
    const out = await task.downloadAsync();
    removeMsg(working);
    const uri = (out as unknown as { uri?: string })?.uri || dest.uri;
    set((x) => ({ flags: { ...x.flags, pack: true }, online: true, connecting: false }));
    addMsg({ role: "bot", text: tx(C.packReady, lang).replace("{f}", name) });
    success();
    if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: "application/pdf", dialogTitle: name, UTI: "com.adobe.pdf" });
    maybeAskRating("pack");
    return true;
  } catch {
    removeMsg(working);
    addMsg({ role: "bot", text: t(C.needsNetwork) });
    return false;
  }
}

/** Ask a question from a tile/home card: queue it and let the chat screen send it. */
export function askInChat(q: string) {
  set({ pendingPrompt: q });
}

export function planNow() {
  const s = get();
  return derivePlan({ profileDone: !!s.profile, profile: s.profile || { name: "", stage: "existing", sector: "retail", district: "", udyam: "no", turn: "lt20", goal: "0" }, flags: s.flags, docs: s.docs, caseId: s.caseId, caseStatus: s.caseStatus });
}

export const _test = { flagsFromCards, uid };
export type { Msg };
