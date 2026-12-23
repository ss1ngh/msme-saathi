/**
 * API client. Never crashes on network failure: errors are typed, `online` flips the offline banner, and
 * write operations that can wait go into an ordered offline queue that flushes when the server is reachable.
 * No secrets here: the app only knows the API base URL.
 */
import { Platform } from "react-native";
import Constants from "expo-constants";
import { get, set, type QueueItem } from "./store";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
  get offline() {
    return this.status === 0;
  }
}

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/** HTTPS only in release builds, unless the presenter explicitly allows LAN HTTP in Demo tools. */
export function baseUrl(): string {
  const s = get();
  const url = s.serverUrl.replace(/\/+$/, "");
  if (!__DEV__ && url.startsWith("http://")) {
    const host = url.slice(7);
    if (!(s.allowHttp && PRIVATE_HOST.test(host))) throw new ApiError(0, "https_required", "HTTPS is required in release builds");
  }
  return url;
}

type Opts = { method?: string; body?: unknown; auth?: boolean; timeout?: number; raw?: boolean };

export async function api<T = unknown>(path: string, o: Opts = {}): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeout ?? 12_000);
  const headers: Record<string, string> = {};
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.auth !== false) {
    const tok = get().token;
    if (tok) headers.authorization = `Bearer ${tok}`;
  }
  let res: Response;
  try {
    res = await fetch(baseUrl() + path, { method: o.method || (o.body !== undefined ? "POST" : "GET"), headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined, signal: ctl.signal });
  } catch (e) {
    clearTimeout(timer);
    if (e instanceof ApiError) throw e;
    const timedOut = ctl.signal.aborted;
    if (get().online || get().connecting !== timedOut) set({ online: false, connecting: timedOut });
    throw new ApiError(0, "network", "Network unavailable");
  } finally {
    clearTimeout(timer);
  }
  if (!get().online || get().connecting) set({ online: true, connecting: false });
  if (res.status === 401 && o.auth !== false) {
    // Token unknown to this server (e.g. server reset): start a fresh session once and retry.
    set({ token: null, sessionId: null });
    await ensureSession();
    return api<T>(path, { ...o, auth: true });
  }
  if (!res.ok) {
    let j: { error?: string; message?: string } = {};
    try {
      j = await res.json();
    } catch {}
    throw new ApiError(res.status, j.error || "http_" + res.status, j.message || `HTTP ${res.status}`);
  }
  if (o.raw) return res as unknown as T;
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

let sessionP: Promise<string> | null = null;
/** Lazily create the device session (partner channel + source from the deep link). */
export function ensureSession(): Promise<string> {
  const s = get();
  if (s.token) return Promise.resolve(s.token);
  if (!sessionP) {
    sessionP = api<{ session_id: string; token: string }>("/v1/sessions", {
      auth: false,
      body: { partner: s.partner, source: s.source, lang: s.lang, platform: Platform.OS, app_version: Constants.expoConfig?.version, persona: s.persona || undefined },
    })
      .then((r) => {
        set({ token: r.token, sessionId: r.session_id });
        return r.token;
      })
      .finally(() => {
        sessionP = null;
      });
  }
  return sessionP;
}

export function enqueue(item: QueueItem) {
  set((s) => ({ queue: [...s.queue, item] }));
  flushQueue();
}

let flushing = false;
/** Send queued writes in order; stops at the first network failure. */
export async function flushQueue() {
  if (flushing || !get().queue.length) return;
  flushing = true;
  try {
    await ensureSession();
    while (get().queue.length) {
      const it = get().queue[0];
      try {
        if (it.kind === "consent") await api("/v1/consent", { body: { lang: it.lang, reminders: it.reminders } });
        if (it.kind === "profile") await api("/v1/profile", { method: "PUT", body: { ...it.profile, lang: it.lang } });
        if (it.kind === "event") await api("/v1/events", { body: { type: it.type, step_key: it.step_key, lang: it.lang, channel: it.channel || "tap" } });
        if (it.kind === "feedback") await api("/v1/feedback", { body: { rating: it.rating, journey: it.journey, lang: it.lang } });
        if (it.kind === "case") {
          const { openCase } = await import("./chat");
          await openCase(it.question, "tap", true);
        }
      } catch (e) {
        if (e instanceof ApiError && e.offline) break; // keep it, try later
        // Server rejected it (4xx): drop it rather than block the queue forever.
      }
      set((s) => ({ queue: s.queue.slice(1) }));
    }
  } catch {
    // offline: try again later
  } finally {
    flushing = false;
  }
}

/** Fire-and-forget client event (queued when offline). */
export function track(type: "plan_viewed" | "reminder_sent" | "step_completed" | "checklist_shown", step_key?: string, channel = "tap") {
  enqueue({ kind: "event", type, step_key, lang: get().lang, channel });
}

/** Multipart upload with progress (XHR: reliable progress events on Android). */
export function uploadMultipart<T>(path: string, file: { uri: string; name: string; type: string }, fields: Record<string, string>, onProgress?: (p: number) => void, timeout = 60_000): Promise<T> {
  return new Promise((resolve, reject) => {
    let url: string;
    try {
      url = baseUrl() + path;
    } catch (e) {
      return reject(e);
    }
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.timeout = timeout;
    const tok = get().token;
    if (tok) xhr.setRequestHeader("authorization", `Bearer ${tok}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      if (!get().online || get().connecting) set({ online: true, connecting: false });
      let j: Record<string, unknown> = {};
      try {
        j = JSON.parse(xhr.responseText || "{}");
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(j as T);
      else reject(new ApiError(xhr.status, String(j.error || "http_" + xhr.status), String(j.message || `HTTP ${xhr.status}`)));
    };
    const fail = (timedOut: boolean) => {
      set({ online: false, connecting: timedOut });
      reject(new ApiError(0, "network", "Network unavailable"));
    };
    xhr.onerror = () => fail(false);
    xhr.ontimeout = () => fail(true);
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    fd.append(Object.keys(fields).includes("__field") ? fields.__field : path.includes("stt") ? "audio" : "file", file as unknown as Blob);
    xhr.send(fd);
  });
}

/** Ping /v1/health; used by the offline banner's auto-retry. */
export async function ping(): Promise<boolean> {
  try {
    await api("/v1/health", { auth: false, timeout: 30_000 });
    flushQueue();
    return true;
  } catch {
    return false;
  }
}
