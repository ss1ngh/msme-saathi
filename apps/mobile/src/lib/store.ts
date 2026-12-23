/**
 * App state: a tiny external store (useSyncExternalStore + selectors) so a new chat message re-renders only what
 * reads it. Persisted to AsyncStorage (debounced); the session token lives in SecureStore.
 */
import { createContext, useContext, useSyncExternalStore, useRef } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import Constants from "expo-constants";
import { docsState, type Card, type DocKey, type DocsState, type JourneyFlags, type Lang, type PartnerChannel, type Profile, type SourceRef } from "@saathi/shared";

export type Role = "user" | "bot" | "counsellor" | "system";
export interface UploadFile {
  uri: string;
  name: string;
  type: string;
  isImage: boolean;
  size?: number;
}export interface Msg {
  id: string;
  role: Role;
  ts: number;
  text?: string;
  channel?: "text" | "voice";
  image?: string;
  fileName?: string;
  cards?: Card[];
  sources?: SourceRef[];
  spoken?: string;
  /** Language of the question this answer belongs to: the answer renders in it, with the other language below. */
  lang?: Lang;
  /** Answer text in both languages for the 🔊 हिंदी / 🔊 English chips. */
  spokenBi?: { hi: string; en: string };
  /** User bubble: the same question in the other language (small grey line). */
  alt?: string;
  offline?: boolean;
  counsellor?: string;
  /** For gate cards: whether the user already answered. */
  resolved?: boolean;
  /** For upload bubbles: 0–1 progress while uploading. */
  progress?: number;
  /** Source file kept so a failed/interrupted upload can be retried. */
  upload?: UploadFile & { expect?: DocKey };
  uploadFailed?: boolean;
  /** Rating card journey key. */
  rating?: { journey: string; value?: number };
  /** Cash-flow form already submitted. */
  done?: boolean;
  /** Reveal text progressively the first time it renders. */
  reveal?: boolean;
}

export type QueueItem =
  | { kind: "consent"; lang: Lang; reminders: boolean }
  | { kind: "profile"; profile: Profile; lang: Lang }
  | { kind: "event"; type: string; step_key?: string; lang: Lang; channel?: string }
  | { kind: "feedback"; rating: number; journey: string; lang: Lang }
  | { kind: "case"; question: string; lang: Lang };

export interface State {
  hydrated: boolean;
  lang: Lang;
  serverUrl: string;
  allowHttp: boolean;
  token: string | null;
  sessionId: string | null;
  partner: PartnerChannel;
  source: string;
  consent: { at: string; reminders: boolean } | null;
  profile: Profile | null;
  flags: JourneyFlags;
  docs: DocsState;
  cash: { sales: number; expenses: number; surplus: number } | null;
  messages: Msg[];
  /** Live counsellor chat is stored separately so it never mixes with the Saathi assistant chat. */
  counsellorMessages: Msg[];
  caseId: string | null;
  caseStatus: string | null;
  caseClosedBy: "user" | "counsellor" | null;
  counsellor: string | null;
  counsellorMinimized: boolean;
  seenCaseMsgs: string[];
  online: boolean;
  connecting: boolean;
  busy: boolean;
  queue: QueueItem[];
  rated: Record<string, boolean>;
  persona: string | null;
  pendingPrompt: string | null;
  expectDoc: DocKey | null;
  lastVoice: boolean;
  /** Show a small English line under Hindi answers. */
  subEnglish: boolean;
}

function defaultServer(): string {
  const env = process.env.EXPO_PUBLIC_API_URL;
  if (env) return env;
  const extra = (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl;
  if (extra) return extra;
  // In development, the API runs on the same laptop as Metro.
  const host = Constants.expoConfig?.hostUri?.split(":")[0];
  return host ? `http://${host}:8787` : "http://192.168.1.2:8787";
}

/** Private LAN hosts (laptop on the same Wi-Fi) may use plain HTTP; public hosts must use HTTPS. */
export function isPrivateHost(url: string): boolean {
  const h = (/^[a-z]+:\/\/([^/:]+)/i.exec(url)?.[1] || "").toLowerCase();
  return h === "localhost" || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith(".local");
}

const initial: State = {
  hydrated: false,
  lang: "hi",
  serverUrl: defaultServer(),
  allowHttp: isPrivateHost(defaultServer()),
  token: null,
  sessionId: null,
  partner: "A",
  source: "direct",
  consent: null,
  profile: null,
  flags: {},
  docs: {},
  cash: null,
  messages: [],
  counsellorMessages: [],
  caseId: null,
  caseStatus: null,
  caseClosedBy: null,
  counsellor: null,
  counsellorMinimized: false,
  seenCaseMsgs: [],
  online: true,
  connecting: false,
  busy: false,
  queue: [],
  rated: {},
  persona: null,
  pendingPrompt: null,
  expectDoc: null,
  lastVoice: false,
  subEnglish: true,
};

let state: State = initial;
const listeners = new Set<() => void>();
const PERSIST: (keyof State)[] = ["lang", "serverUrl", "allowHttp", "sessionId", "partner", "source", "consent", "profile", "flags", "docs", "cash", "messages", "counsellorMessages", "caseId", "caseStatus", "caseClosedBy", "counsellor", "counsellorMinimized", "seenCaseMsgs", "queue", "rated", "persona", "subEnglish"];
const KEY = "saathi:v1";
const TOKEN_KEY = "saathi.token";
let saveT: ReturnType<typeof setTimeout> | null = null;

export function get() {
  return state;
}

export function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  listeners.forEach((l) => l());
  if (state.hydrated) {
    if (saveT) clearTimeout(saveT);
    saveT = setTimeout(persist, 400);
    if ("token" in p) (p.token ? SecureStore.setItemAsync(TOKEN_KEY, p.token) : SecureStore.deleteItemAsync(TOKEN_KEY)).catch(() => {});
  }
}

async function persist() {
  const out: Record<string, unknown> = {};
  for (const k of PERSIST) out[k] = state[k];
  out.messages = state.messages.slice(-80).map((m) => ({ ...m, reveal: false, progress: undefined }));
  await AsyncStorage.setItem(KEY, JSON.stringify(out)).catch(() => {});
}

export async function hydrate() {
  try {
    const [raw, token] = await Promise.all([AsyncStorage.getItem(KEY), SecureStore.getItemAsync(TOKEN_KEY).catch(() => null)]);
    const saved = raw ? (JSON.parse(raw) as Partial<State>) : {};
    // Older builds mixed counsellor messages into the Saathi transcript; split them out on upgrade.
    let savedMessages = saved.messages;
    let savedCounsellor = saved.counsellorMessages;
    if (!Array.isArray(savedCounsellor)) {
      const all = Array.isArray(savedMessages) ? savedMessages : [];
      savedCounsellor = all.filter((m) => m.role === "counsellor");
      savedMessages = all.filter((m) => m.role !== "counsellor");
    }
    state = {
      ...state,
      ...saved,
      messages: savedMessages ?? state.messages,
      counsellorMessages: savedCounsellor ?? state.counsellorMessages,
      token: token || null,
      hydrated: true,
    };
  } catch {
    state = { ...state, hydrated: true };
  }
  listeners.forEach((l) => l());
}

/** Wipe everything on this phone except the server URL (presenter "Reset this phone" / delete my data). */
export async function resetPhone(keep: Partial<State> = {}) {
  const serverUrl = state.serverUrl;
  const allowHttp = state.allowHttp;
  await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
  await AsyncStorage.removeItem(KEY).catch(() => {});
  state = { ...initial, serverUrl, allowHttp, hydrated: true, ...keep };
  listeners.forEach((l) => l());
  persist();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

function shallowEq(a: unknown, b: unknown) {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Select a slice; re-renders only when the slice changes (shallow). */
export function useStore<T>(sel: (s: State) => T): T {
  const last = useRef<{ v: T } | null>(null);
  return useSyncExternalStore(
    subscribe,
    () => {
      const v = sel(state);
      if (last.current && shallowEq(last.current.v, v)) return last.current.v;
      last.current = { v };
      return v;
    },
    () => sel(state),
  );
}

/** A message renders in its own language (the question's), not the app setting. */
export const MsgLang = createContext<Lang | null>(null);
export const useLang = (): Lang => {
  const o = useContext(MsgLang);
  const l = useStore((s) => s.lang);
  return o ?? l;
};

let n = 0;
export const uid = (p = "m") => `${p}_${Date.now().toString(36)}_${(n++).toString(36)}`;

export function addMsg(m: Omit<Msg, "id" | "ts"> & { id?: string }) {
  const msg: Msg = { id: m.id || uid(), ts: Date.now(), ...m };
  set((s) => ({ messages: [...s.messages, msg] }));
  return msg.id;
}
export function updateMsg(id: string, patch: Partial<Msg>) {
  set((s) => ({ messages: s.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)) }));
}
export function removeMsg(id: string) {
  set((s) => ({ messages: s.messages.filter((m) => m.id !== id) }));
}

export function addCounsellorMsg(m: Omit<Msg, "id" | "ts"> & { id?: string }) {
  const msg: Msg = { id: m.id || uid("c"), ts: Date.now(), ...m };
  set((s) => ({ counsellorMessages: [...s.counsellorMessages, msg] }));
  return msg.id;
}
export function updateCounsellorMsg(id: string, patch: Partial<Msg>) {
  set((s) => ({ counsellorMessages: s.counsellorMessages.map((m) => (m.id === id ? { ...m, ...patch } : m)) }));
}
/** The counsellor chat only becomes active once a counsellor has actually replied. */
export function counsellorChatActive(s: Pick<State, "caseStatus" | "counsellorMessages">): boolean {
  return s.caseStatus === "in_progress" && s.counsellorMessages.some((m) => m.role === "counsellor");
}

export function setProfileLocal(p: Profile) {
  set((s) => ({ profile: p, docs: { ...docsState(p, []), ...Object.fromEntries(Object.entries(s.docs).filter(([, v]) => v)) } }));
}
