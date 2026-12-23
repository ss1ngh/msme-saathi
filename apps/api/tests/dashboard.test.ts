import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "saathi-api-test-"));
const dbUrl = "file:" + path.join(tmpDir, "test.db");
const DASHBOARD_KEY = "test-dashboard-key";

process.env.DATABASE_URL = dbUrl;
process.env.DASHBOARD_API_KEY = DASHBOARD_KEY;
process.env.SESSION_SECRET = "test-session-secret-for-vitest-only";
process.env.LLM_PROVIDER = "none";
process.env.STT_PROVIDER = "none";

type App = Awaited<ReturnType<typeof import("../src/server").buildServer>>;
let app: App;
let db: typeof import("../src/db").db;

async function createSession() {
  const res = await app.inject({ method: "POST", url: "/v1/sessions", payload: { partner: "A", source: "direct", lang: "en" } });
  expect(res.statusCode).toBe(200);
  return res.json() as { session_id: string; token: string };
}

async function consent(token: string) {
  const res = await app.inject({ method: "POST", url: "/v1/consent", headers: { authorization: `Bearer ${token}` }, payload: { lang: "en", reminders: true } });
  expect(res.statusCode).toBe(200);
}

function multipartPdf(boundary: string): Buffer {
  return Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="type"\r\n\r\nbank\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="lang"\r\n\r\nen\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="test.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
    Buffer.from("%PDF-1.4\n% test specimen\n%%EOF\n"),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
}

beforeAll(async () => {
  execSync("npx prisma db push --skip-generate", { cwd: API_ROOT, env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });
  const server = await import("../src/server");
  const dbMod = await import("../src/db");
  db = dbMod.db;
  app = await server.buildServer({ logger: false });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await db?.$disconnect();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("API auth failures", () => {
  it("rejects missing and wrong dashboard keys", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/totals" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/v1/totals", headers: { "x-api-key": "wrong" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/v1/sessions", headers: { "x-api-key": "wrong" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/v1/totals", headers: { "x-api-key": DASHBOARD_KEY } })).statusCode).toBe(200);
  });

  it("rejects missing and invalid session tokens", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/session" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/v1/session", headers: { authorization: "Bearer nope" } })).statusCode).toBe(401);
  });
});

describe("lastSeenAt updates on authenticated mobile requests", () => {
  it("updates on profile save, chat and document upload", async () => {
    const s = await createSession();
    await consent(s.token);
    const old = new Date("2020-01-01T00:00:00.000Z");
    const reset = () => db.session.update({ where: { id: s.session_id }, data: { lastSeenAt: old } });
    const lastSeen = async () => (await db.session.findUniqueOrThrow({ where: { id: s.session_id } })).lastSeenAt;

    await reset();
    const profile = await app.inject({
      method: "PUT",
      url: "/v1/profile",
      headers: { authorization: `Bearer ${s.token}` },
      payload: { name: "Test Meena", stage: "existing", sector: "handloom", district: "Varanasi, Uttar Pradesh", udyam: "yes", turn: "near40", goal: "500000", lang: "en" },
    });
    expect(profile.statusCode).toBe(200);
    expect((await lastSeen()).getTime()).toBeGreaterThan(old.getTime());

    await reset();
    const chat = await app.inject({ method: "POST", url: "/v1/chat", headers: { authorization: `Bearer ${s.token}` }, payload: { q: "What documents do I need for a loan?", lang: "en" } });
    expect(chat.statusCode).toBe(200);
    expect((await lastSeen()).getTime()).toBeGreaterThan(old.getTime());

    await reset();
    const boundary = "----saathiTestBoundary";
    const upload = await app.inject({
      method: "POST",
      url: "/v1/documents",
      headers: { authorization: `Bearer ${s.token}`, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: multipartPdf(boundary),
    });
    expect(upload.statusCode).toBe(200);
    expect((await lastSeen()).getTime()).toBeGreaterThan(old.getTime());
  });
});

describe("dashboard totals, sessions pagination, masking and audit", () => {
  it("computes totals in the API and paginates sessions with profile name", async () => {
    const s = await createSession();
    await consent(s.token);
    await app.inject({
      method: "PUT",
      url: "/v1/profile",
      headers: { authorization: `Bearer ${s.token}` },
      payload: { name: "Paged User", stage: "existing", sector: "retail", district: "Jaunpur, Uttar Pradesh", udyam: "no", turn: "lt20", goal: "200000", lang: "en" },
    });
    await app.inject({ method: "POST", url: "/v1/chat", headers: { authorization: `Bearer ${s.token}` }, payload: { q: "Namaste", lang: "en" } });
    await db.document.create({ data: { sessionId: s.session_id, typ: "kyc", status: "recognised", method: "test", confidence: 0.9, maskedFields: JSON.stringify({ name: "Paged User", last4: "1234" }), filePath: path.join(tmpDir, "secret-original.enc"), mime: "image/png", sizeBytes: 10, expiresAt: new Date(Date.now() + 86400_000) } });

    const totals = await app.inject({ method: "GET", url: "/v1/totals", headers: { "x-api-key": DASHBOARD_KEY } });
    expect(totals.statusCode).toBe(200);
    const body = totals.json() as { totals: Record<string, number> };
    expect(body.totals.users).toBeGreaterThanOrEqual(1);
    expect(body.totals.active_last_5_min).toBeGreaterThanOrEqual(1);
    expect(body.totals.active_since_midnight_ist).toBeGreaterThanOrEqual(1);
    expect(body.totals.documents_uploaded).toBeGreaterThanOrEqual(1);
    expect(body.totals.conversations).toBeGreaterThanOrEqual(1);

    const list = await app.inject({ method: "GET", url: "/v1/sessions?page=1&page_size=1", headers: { "x-api-key": DASHBOARD_KEY } });
    expect(list.statusCode).toBe(200);
    const page = list.json() as { sessions: Array<{ profile: { name: string } | null; last_seen_at: string; counts: { messages: number } }>; total: number; page: number; page_size: number; total_pages: number };
    expect(page.sessions).toHaveLength(1);
    expect(page.total).toBeGreaterThanOrEqual(2);
    expect(page.page).toBe(1);
    expect(page.page_size).toBe(1);
    expect(page.total_pages).toBe(page.total);
    expect(page.sessions[0].last_seen_at).toBeTruthy();
  });

  it("returns masked document metadata only and never leaks file paths or bytes", async () => {
    const s = await createSession();
    await consent(s.token);
    const doc = await db.document.create({ data: { sessionId: s.session_id, typ: "kyc", status: "recognised", method: "test", confidence: 0.9, maskedFields: JSON.stringify({ name: "Meena Devi", last4: "5678" }), filePath: path.join(tmpDir, "never-expose.enc"), mime: "image/png", sizeBytes: 42, expiresAt: new Date(Date.now() + 86400_000) } });
    const unaccepted = await db.document.create({ data: { sessionId: s.session_id, typ: "other", status: "unclear", method: "test", confidence: 0.2, maskedFields: "{}", mime: "image/png", sizeBytes: 12, expiresAt: new Date(Date.now() + 86400_000) } });
    const res = await app.inject({ method: "GET", url: `/v1/sessions/${s.session_id}`, headers: { "x-api-key": DASHBOARD_KEY } });
    expect(res.statusCode).toBe(200);
    const payload = res.json() as { documents: Array<Record<string, unknown>> };
    expect(payload.documents).toHaveLength(1);
    expect(payload.documents[0].id).toBe(doc.id);
    expect(payload.documents.some((entry) => entry.id === unaccepted.id)).toBe(false);
    expect(payload.documents[0].masked_fields).toEqual({ name: "Meena Devi", last4: "5678" });
    expect(payload.documents[0].file_stored).toBe(true);
    expect("filePath" in payload.documents[0]).toBe(false);
    expect(res.body).not.toContain("never-expose");
    expect(res.body).not.toContain(tmpDir);
  });

  it("audits a counsellor session open but not 10s poll reads", async () => {
    const s = await createSession();
    const before = await db.audit.count({ where: { sessionId: s.session_id, action: "dashboard" } });
    await app.inject({ method: "GET", url: `/v1/sessions/${s.session_id}`, headers: { "x-api-key": DASHBOARD_KEY } });
    await app.inject({ method: "GET", url: `/v1/sessions/${s.session_id}`, headers: { "x-api-key": DASHBOARD_KEY } });
    expect(await db.audit.count({ where: { sessionId: s.session_id, action: "dashboard" } })).toBe(before);
    await app.inject({ method: "GET", url: `/v1/sessions/${s.session_id}?open=1`, headers: { "x-api-key": DASHBOARD_KEY } });
    expect(await db.audit.count({ where: { sessionId: s.session_id, action: "dashboard" } })).toBe(before + 1);
  });

  it("marks consent-withdrawn sessions as data deleted", async () => {
    const s = await createSession();
    await consent(s.token);
    await app.inject({ method: "PUT", url: "/v1/profile", headers: { authorization: `Bearer ${s.token}` }, payload: { name: "Deleted User", stage: "existing", sector: "retail", district: "Varanasi", udyam: "no", turn: "lt20", goal: "0", lang: "en" } });
    expect((await app.inject({ method: "DELETE", url: "/v1/consent", headers: { authorization: `Bearer ${s.token}` } })).statusCode).toBe(200);

    const list = await app.inject({ method: "GET", url: "/v1/sessions?page=1&page_size=100", headers: { "x-api-key": DASHBOARD_KEY } });
    const row = (list.json() as { sessions: Array<{ id: string; consent_active: boolean; data_deleted: boolean; profile: unknown }> }).sessions.find((x) => x.id === s.session_id);
    expect(row).toMatchObject({ consent_active: false, data_deleted: true, profile: null });

    const detail = await app.inject({ method: "GET", url: `/v1/sessions/${s.session_id}`, headers: { "x-api-key": DASHBOARD_KEY } });
    expect(detail.json()).toMatchObject({ data_deleted: true, profile: null, conversation: [], documents: [] });
  });
});

describe("escalations", () => {
  it("logs a new escalation every time the same session asks", async () => {
    const s = await createSession();
    await consent(s.token);
    const first = await app.inject({
      method: "POST",
      url: "/v1/cases",
      headers: { authorization: `Bearer ${s.token}` },
      payload: { question: "First escalation question", lang: "en" },
    });
    const second = await app.inject({
      method: "POST",
      url: "/v1/cases",
      headers: { authorization: `Bearer ${s.token}` },
      payload: { question: "Second escalation question", lang: "en" },
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(first.json().case_id).not.toBe(second.json().case_id);
    expect(await db.case.count({ where: { sessionId: s.session_id } })).toBe(2);
    expect(await db.event.count({ where: { sessionId: s.session_id, type: "case_created" } })).toBe(2);
  });
});

describe("dashboard escalation actions", () => {
  it("resolves and deletes a case from the dashboard", async () => {
    const s = await createSession();
    await consent(s.token);
    const created = await app.inject({
      method: "POST",
      url: "/v1/cases",
      headers: { authorization: `Bearer ${s.token}` },
      payload: { question: "Need help with a loan", lang: "en" },
    });
    const caseId = created.json().case_id as string;

    const resolved = await app.inject({
      method: "PATCH",
      url: `/v1/cases/${caseId}`,
      headers: { "x-api-key": DASHBOARD_KEY },
      payload: { action: "close" },
    });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json().status).toBe("resolved");

    const deleted = await app.inject({
      method: "DELETE",
      url: `/v1/cases/${caseId}`,
      headers: { "x-api-key": DASHBOARD_KEY },
    });
    expect(deleted.statusCode).toBe(200);
    expect(await db.case.findUnique({ where: { id: caseId } })).toBeNull();
    expect(await db.event.count({ where: { caseId } })).toBe(0);
  });
});

describe("counsellor chat close", () => {
  it("closes from the app as user and blocks further messages", async () => {
    const s = await createSession();
    await consent(s.token);
    const created = await app.inject({
      method: "POST",
      url: "/v1/cases",
      headers: { authorization: `Bearer ${s.token}` },
      payload: { question: "Please connect me", lang: "en" },
    });
    const caseId = created.json().case_id as string;
    await app.inject({
      method: "POST",
      url: `/v1/cases/${caseId}/messages`,
      headers: { "x-api-key": DASHBOARD_KEY },
      payload: { text: "Hello from counsellor", counsellor: "Counsellor" },
    });
    const closed = await app.inject({ method: "POST", url: `/v1/cases/${caseId}/close`, headers: { authorization: `Bearer ${s.token}` } });
    expect(closed.statusCode).toBe(200);
    expect(closed.json()).toMatchObject({ id: caseId, status: "closed", closed_by: "user" });
    const blocked = await app.inject({
      method: "POST",
      url: `/v1/cases/${caseId}/messages`,
      headers: { authorization: `Bearer ${s.token}` },
      payload: { text: "After close" },
    });
    expect(blocked.statusCode).toBe(409);
  });

  it("closes from the dashboard as counsellor without marking it resolved", async () => {
    const s = await createSession();
    await consent(s.token);
    const created = await app.inject({
      method: "POST",
      url: "/v1/cases",
      headers: { authorization: `Bearer ${s.token}` },
      payload: { question: "Need a reply", lang: "en" },
    });
    const caseId = created.json().case_id as string;
    await app.inject({
      method: "POST",
      url: `/v1/cases/${caseId}/messages`,
      headers: { "x-api-key": DASHBOARD_KEY },
      payload: { text: "Counsellor reply" },
    });
    const closed = await app.inject({
      method: "PATCH",
      url: `/v1/cases/${caseId}`,
      headers: { "x-api-key": DASHBOARD_KEY },
      payload: { action: "close_chat" },
    });
    expect(closed.statusCode).toBe(200);
    expect(closed.json()).toMatchObject({ status: "closed", closed_by: "counsellor" });
    const blocked = await app.inject({
      method: "POST",
      url: `/v1/cases/${caseId}/messages`,
      headers: { "x-api-key": DASHBOARD_KEY },
      payload: { text: "One more" },
    });
    expect(blocked.statusCode).toBe(409);
  });
});

describe("speech to text", () => {
  it("returns stt_unavailable after draining audio when no provider is configured", async () => {
    const s = await createSession();
    const boundary = "----saathiAudioBoundary";
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="speech.m4a"\r\nContent-Type: audio/m4a\r\n\r\n`),
      Buffer.from("not-real-audio"),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await app.inject({
      method: "POST",
      url: "/v1/stt?lang=en",
      headers: {
        authorization: `Bearer ${s.token}`,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload,
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: "stt_unavailable" });
  });
});

describe("cross-session isolation", () => {
  it("does not let one session mutate another session's document", async () => {
    const a = await createSession();
    const b = await createSession();
    await consent(a.token);
    await consent(b.token);
    const doc = await db.document.create({ data: { sessionId: b.session_id, typ: "kyc", status: "recognised", method: "test", confidence: 1, maskedFields: "{}", mime: "image/png", sizeBytes: 1, expiresAt: new Date(Date.now() + 86400_000) } });
    const res = await app.inject({ method: "PATCH", url: `/v1/documents/${doc.id}`, headers: { authorization: `Bearer ${a.token}` }, payload: { type: "bank", lang: "en" } });
    expect(res.statusCode).toBe(404);
  });
});
