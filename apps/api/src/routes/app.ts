/** App endpoints (/v1). Authenticated with the device session token from POST /v1/sessions. */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db";
import { DEMO_MODE } from "../env";
import { answer } from "../pipeline";
import { getSTT, getTTS, sanitizeTranscript } from "../providers/speech";
import { getOCRChain } from "../providers/ocr";
import { renderPack, packFilename } from "../pdf/pack";
import { detectLang, translate } from "../server/translate";
import { decryptFromDisk, encryptToDisk, removeFile } from "../server/crypto";
import { applyReading, CHECKLIST_TYPES } from "../server/documents";
import { extractBankStatement } from "../services/financialExtraction";
import { recomputeRiskSnapshot } from "../services/financialSnapshots";
import { audit, logEvent } from "../server/events";
import { newSessionId, requireSession, sessionToken } from "../server/auth";
import { rateLimit } from "../server/ratelimit";
import { caseView, createCase, deletePersonalData, docsOf, flagsOf, getSession, journeyOf, profileOf, setFlags, trackPlan } from "../server/state";
import { bus, publish } from "../server/bus";
import { S, sessionAuth } from "./schemas";
import { RULES_VERSION, derivePlan, inr, kbFromJson, normPartner, type JourneyFlags, type Lang } from "@saathi/shared";

const CONSENT_VERSION = "consent-v1.0";
const CONSENT_PURPOSE = "Suggest the right checklists and next steps (business stage, sector, district, Udyam status, goal)";
const MANUAL_STEPS: Record<string, keyof JourneyFlags> = { gem_onboarding: "gem", udyam_register: "udyam_register", fssai: "fssai", account: "account", dic: "dic", pmegp: "pmegp" };
const langOf = (x: unknown): Lang => (x === "en" ? "en" : "hi");

export async function sessionState(sessionId: string) {
  const s = await getSession(sessionId);
  if (!s) return null;
  const consent = await db.consent.findFirst({ where: { sessionId, withdrawnAt: null }, orderBy: { grantedAt: "desc" } });
  const j = await journeyOf(sessionId);
  const c = j.caseId ? await db.case.findUnique({ where: { id: j.caseId } }) : null;
  return {
    session_id: s.id,
    lang: s.lang,
    partner_channel: s.partner,
    source: s.source,
    consent: consent ? { version: consent.version, purpose: consent.purpose, granted_at: consent.grantedAt.toISOString(), reminders: consent.reminders } : null,
    profile: s.profile ? profileOf(s) : null,
    flags: flagsOf(s),
    docs: j.docs,
    cash: s.cash ? JSON.parse(s.cash) : null,
    plan: derivePlan(j),
    case: c ? caseView(c) : null,
  };
}

export default async function appRoutes(app: FastifyInstance) {
  /* ---------- sessions ---------- */
  app.post(
    "/sessions",
    {
      preHandler: rateLimit(30),
      schema: {
        tags: ["app"],
        summary: "Start a device session (partner channel + source from the QR / deep link)",
        body: {
          type: "object",
          properties: { partner: S.partner, source: { type: "string", maxLength: 20 }, lang: S.lang, platform: { type: "string" }, app_version: { type: "string" }, persona: { type: "string" } },
        },
        response: { 200: { type: "object", properties: { session_id: { type: "string" }, token: { type: "string" }, partner_channel: { type: "string" }, source: { type: "string" } } } },
      },
    },
    async (req) => {
      const b = (req.body || {}) as Record<string, string>;
      const id = newSessionId();
      const source = /^[a-z_]{2,20}$/.test(b.source || "") ? b.source : "direct";
      const s = await db.session.create({ data: { id, partner: normPartner(b.partner), source, lang: langOf(b.lang), platform: b.platform?.slice(0, 20), appVersion: b.app_version?.slice(0, 20), persona: b.persona?.slice(0, 20) } });
      await logEvent({ type: "session_start", sessionId: id, partner: s.partner, source: s.source, lang: s.lang, channel: "tap" });
      return { session_id: id, token: sessionToken(id), partner_channel: s.partner, source: s.source };
    },
  );

  app.get("/session", { preHandler: requireSession, schema: { tags: ["app"], summary: "This device's state: consent, profile, docs, plan, case", security: sessionAuth } }, async (req, reply) => {
    const st = await sessionState(req.sessionId!);
    if (!st) return reply.code(404).send({ error: "unknown_session" });
    return st;
  });

  /* ---------- consent (D11, V2) ---------- */
  app.post(
    "/consent",
    {
      preHandler: requireSession,
      schema: {
        tags: ["app"],
        summary: "Record consent (purpose, version, timestamp)",
        security: sessionAuth,
        body: { type: "object", required: ["lang"], properties: { lang: S.lang, reminders: { type: "boolean" }, version: { type: "string" } } },
      },
    },
    async (req) => {
      const b = req.body as { lang: Lang; reminders?: boolean };
      const c = await db.consent.create({ data: { sessionId: req.sessionId!, purpose: CONSENT_PURPOSE, version: CONSENT_VERSION, lang: b.lang, reminders: b.reminders !== false } });
      await db.session.update({ where: { id: req.sessionId! }, data: { lang: b.lang } });
      await logEvent({ type: "consent_given", sessionId: req.sessionId!, lang: b.lang, channel: "tap" });
      await audit({ sessionId: req.sessionId!, actor: "user", action: "consent", step: "grant", result: `${CONSENT_VERSION} · reminders=${c.reminders}` });
      return { consent_id: c.id, version: c.version, purpose: c.purpose, granted_at: c.grantedAt.toISOString() };
    },
  );

  app.delete("/consent", { preHandler: requireSession, schema: { tags: ["app"], summary: "Withdraw consent: deletes profile, documents and conversation; logs it", security: sessionAuth } }, async (req) => {
    const sid = req.sessionId!;
    await db.consent.updateMany({ where: { sessionId: sid, withdrawnAt: null }, data: { withdrawnAt: new Date() } });
    const r = await deletePersonalData(sid);
    await logEvent({ type: "consent_withdrawn", sessionId: sid, channel: "tap" });
    await audit({ sessionId: sid, actor: "user", action: "consent", step: "withdraw", result: `consent withdrawn; deleted profile, ${r.documents} document(s), conversation and case context` });
    return { withdrawn: true, deleted: { profile: true, documents: r.documents, conversation: true } };
  });

  /* ---------- profile (D3, V3) ---------- */
  app.put("/profile", { preHandler: requireSession, schema: { tags: ["app"], summary: "Save the consented profile (captured once, reused by every agent)", security: sessionAuth, body: { ...S.profile, properties: { ...S.profile.properties, lang: S.lang } } } }, async (req, reply) => {
    const sid = req.sessionId!;
    const consent = await db.consent.findFirst({ where: { sessionId: sid, withdrawnAt: null } });
    if (!consent) return reply.code(403).send({ error: "no_consent", message: "Consent is required before a profile is saved." });
    const b = req.body as Record<string, string>;
    const data = { name: (b.name || "").trim().slice(0, 60), stage: b.stage, sector: b.sector, district: (b.district || "").trim().slice(0, 80), udyam: b.udyam, turn: b.turn, goal: b.goal };
    const existed = await db.profile.findUnique({ where: { sessionId: sid } });
    await trackPlan(sid, b.lang || null, () => db.profile.upsert({ where: { sessionId: sid }, create: { sessionId: sid, ...data }, update: data }));
    if (!existed) await logEvent({ type: "profile_completed", sessionId: sid, lang: b.lang, channel: "tap", district: data.district.split(",")[0].trim() });
    await recomputeRiskSnapshot(sid).catch(() => null);
    return sessionState(sid);
  });

  /* ---------- chat (S4, D5, D8–D10) ---------- */
  app.post(
    "/chat",
    {
      preHandler: [requireSession, rateLimit(40)],
      schema: {
        tags: ["app"],
        summary: "Ask Saathi. Runs the guardrail pipeline; returns cards, KB-sourced chips, decision, confidence, trace",
        security: sessionAuth,
        body: { type: "object", required: ["q"], properties: { q: { type: "string", minLength: 1, maxLength: 2000 }, q_hi: { type: "string", maxLength: 2000 }, q_en: { type: "string", maxLength: 2000 }, spoken_lang: S.lang, lang: S.lang, channel: { type: "string", enum: ["text", "voice"] } } },
      },
    },
    async (req) => {
      const b = req.body as { q: string; q_hi?: string; q_en?: string; spoken_lang?: Lang; lang?: Lang; channel?: "text" | "voice" };
      return answer(req.sessionId!, b.q, langOf(b.lang), b.channel === "voice" ? "voice" : "text", { q_hi: b.q_hi, q_en: b.q_en, spoken_lang: b.spoken_lang === "hi" || b.spoken_lang === "en" ? b.spoken_lang : undefined });
    },
  );

  /* ---------- translation (counsellor messages, other-language lines) ---------- */
  app.post(
    "/translate",
    { preHandler: [requireSession, rateLimit(60)], schema: { tags: ["app"], summary: "Translate a short text to hi or en (LLM, cached). text is null when unavailable (e.g. rate limit)", security: sessionAuth, body: { type: "object", required: ["text", "to"], properties: { text: { type: "string", maxLength: 2000 }, to: S.lang } } } },
    async (req) => {
      const b = req.body as { text: string; to: Lang };
      return { text: await translate(b.text, b.to === "en" ? "en" : "hi"), to: b.to };
    },
  );

  /* ---------- speech (S1) ---------- */
  app.post(
    "/stt",
    { preHandler: [requireSession, rateLimit(30)], schema: { tags: ["app"], summary: "Speech to text (multipart field 'audio', m4a/wav, ≤30 s). 503 if no STT provider is configured", security: sessionAuth, querystring: { type: "object", properties: { lang: S.lang } }, consumes: ["multipart/form-data"] } },
    async (req, reply) => {
      const lang = langOf((req.query as { lang?: string }).lang);
      // Drain the multipart upload before replying 503; an early response can surface as a network error on Android.
      const f = await req.file({ limits: { fileSize: 3_000_000 } });
      if (!f) return reply.code(400).send({ error: "no_audio" });
      const buf = await f.toBuffer();
      const stt = getSTT();
      if (!stt) return reply.code(503).send({ error: "stt_unavailable", message: "Voice input is not configured on the server (set STT_PROVIDER and its key). Please type instead." });
      const t0 = Date.now();
      try {
        const raw = sanitizeTranscript(await stt.transcribe(buf, f.mimetype, lang));
        // Whisper auto-detects; then decide the spoken language from the transcript (one LLM call at most).
        const d = await detectLang(raw);
        const text = d.text;
        const other = d.lang === "hi" ? "en" : "hi";
        const tr = text ? await translate(text, other) : "";
        const text_hi = d.lang === "hi" ? text : tr || null;
        const text_en = d.lang === "en" ? text : tr || null;
        await audit({ sessionId: req.sessionId!, action: "stt", step: stt.provider, result: `${Math.round(buf.length / 1024)} KB → ${text.length} chars · ${d.lang} (${d.how}) in ${Date.now() - t0} ms` });
        return { text, spoken_lang: d.lang, text_hi, text_en, raw, app_lang: lang, provider: stt.provider, model: stt.model, latency_ms: Date.now() - t0 };
      } catch (e) {
        req.log.warn({ err: e }, "stt failed");
        return reply.code(502).send({ error: "stt_failed", message: "Couldn’t understand the audio. Please try again or type." });
      }
    },
  );

  app.post(
    "/tts",
    { preHandler: [requireSession, rateLimit(30)], schema: { tags: ["app"], summary: "Text to speech. 204 + X-TTS-Provider: device means the phone speaks it (expo-speech)", security: sessionAuth, body: { type: "object", required: ["text"], properties: { text: { type: "string", maxLength: 1500 }, lang: S.lang } } } },
    async (req, reply) => {
      const b = req.body as { text: string; lang?: Lang };
      const tts = getTTS();
      if (!tts) return reply.code(204).header("x-tts-provider", "device").send();
      try {
        const out = await tts.speak(b.text, langOf(b.lang));
        return reply.header("content-type", out.mime).header("x-tts-provider", tts.provider).send(Buffer.from(out.audio));
      } catch {
        return reply.code(204).header("x-tts-provider", "device").send();
      }
    },
  );

  /* ---------- documents (S2) ---------- */
  app.post(
    "/documents",
    {
      preHandler: [requireSession, rateLimit(20)],
      schema: {
        tags: ["app"],
        summary: "Upload a photo or PDF (multipart 'file'; optional fields 'type' to pre-select, 'lang'). Reads, masks IDs, ticks the checklist",
        security: sessionAuth,
        consumes: ["multipart/form-data"],
      },
    },
    async (req, reply) => {
      const sid = req.sessionId!;
      const t0 = Date.now();
      let f;
      try {
        f = await req.file({ limits: { fileSize: 10_000_000 } });
      } catch {
        return reply.code(400).send({ error: "upload_incomplete" });
      }
      if (!f) return reply.code(400).send({ error: "no_file" });
      const fields = f.fields as Record<string, { value?: string } | undefined>;
      const lang = langOf(fields.lang?.value);
      const preType = fields.type?.value && CHECKLIST_TYPES.includes(fields.type.value) ? fields.type.value : null;
      let buf: Buffer;
      try {
        buf = await f.toBuffer();
      } catch {
        return reply.code(400).send({ error: "upload_incomplete" });
      }
      if (f.file.truncated) return reply.code(413).send({ error: "too_large", message: "File is larger than 10 MB." });
      if (f.file.readableEnded === false) return reply.code(400).send({ error: "upload_incomplete" });
      const mime = sniffMime(buf, f.mimetype, f.filename);
      if (!mime) {
        req.log.warn({ declared: f.mimetype, filename: f.filename, size: buf.length }, "unsupported upload type");
        return reply.code(415).send({ error: "unsupported_type", message: "Please send a photo (JPEG/PNG) or a PDF." });
      }
      // Only a complete upload reaches the database: write the encrypted file first, then insert the row.
      const docId = crypto.randomUUID();
      const filePath = encryptToDisk(docId, buf);
      let doc;
      try {
        doc = await db.document.create({
          data: { id: docId, sessionId: sid, typ: "pending", status: "pending", method: "pending", mime, sizeBytes: buf.length, filePath, expiresAt: new Date(Date.now() + (DEMO_MODE ? 24 : 24 * 30) * 3600_000) },
        });
      } catch (e) {
        removeFile(filePath);
        throw e;
      }
      await logEvent({ type: "document_uploaded", sessionId: sid, lang, channel: "upload", docType: preType });

      const extractIfBank = async (outcome: Awaited<ReturnType<typeof applyReading>>) => {
        if (outcome.status === "recognised" && outcome.type === "bank") {
          // Extract while the upload buffer is still in memory; failures are persisted as needs_review.
          await extractBankStatement({ documentId: doc.id, sessionId: sid, buffer: buf, mime, method: outcome.method });
        }
        return outcome;
      };
      // Pre-selected from a checklist "Upload" button: trust the user's choice, still screen legibility if a reader exists.
      if (preType && !mime.startsWith("image/")) return extractIfBank(await applyReading(doc.id, { type: preType, legible: true, confidence: 1 }, "manual (from checklist button)", lang, t0));
      const chain = mime.startsWith("image/") ? getOCRChain() : [];
      for (const reader of chain) {
        try {
          const r = await reader.read(buf, mime);
          if (preType && r.legible && r.confidence >= 0.6 && r.type !== preType) r.type = preType; // user's explicit choice wins on type
          return extractIfBank(await applyReading(doc.id, r, reader.provider, lang, t0));
        } catch (e) {
          req.log.warn({ err: e, reader: reader.provider }, "document reader failed; trying next");
        }
      }
      if (preType) return extractIfBank(await applyReading(doc.id, { type: preType, legible: true, confidence: 1 }, "manual (from checklist button)", lang, t0));
      await audit({ sessionId: sid, action: "document", step: "reader", result: "no reader available → manual type picker", ok: false });
      return { document_id: doc.id, status: "needs_type", type: "pending", legible: true, confidence: 0, name: null, period: null, last4: null, method: "manual", cards: [{ type: "doc_picker", uploadId: doc.id }], docs: await docsOf(sid, profileOf(await getSession(sid))) };
    },
  );

  app.patch(
    "/documents/:id",
    { preHandler: requireSession, schema: { tags: ["app"], summary: "Manual document-type pick (fallback when no reader is configured)", security: sessionAuth, body: { type: "object", required: ["type"], properties: { type: { type: "string" }, lang: S.lang } } } },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const b = req.body as { type: string; lang?: Lang };
      const doc = await db.document.findUnique({ where: { id } });
      if (!doc || doc.sessionId !== req.sessionId) return reply.code(404).send({ error: "not_found" });
      const out = await applyReading(id, { type: b.type, legible: true, confidence: 1 }, "manual type picker", langOf(b.lang), Date.now());
      if (out.status === "recognised" && out.type === "bank" && doc.filePath) {
        try {
          const buf = decryptFromDisk(doc.filePath);
          await extractBankStatement({ documentId: doc.id, sessionId: doc.sessionId, buffer: buf, mime: doc.mime || "application/octet-stream", method: out.method });
        } catch (e) {
          req.log.warn({ err: e }, "bank extraction skipped: could not read stored file");
        }
      }
      return out;
    },
  );

  /* ---------- cash-flow template ---------- */
  app.post(
    "/cashflow",
    { preHandler: requireSession, schema: { tags: ["app"], summary: "Simple cash-flow template: monthly sales and expenses → surplus; ticks the checklist", security: sessionAuth, body: { type: "object", required: ["sales", "expenses"], properties: { sales: { type: "number", minimum: 0, maximum: 1e9 }, expenses: { type: "number", minimum: 0, maximum: 1e9 }, lang: S.lang } } } },
    async (req) => {
      const sid = req.sessionId!;
      const b = req.body as { sales: number; expenses: number; lang?: Lang };
      const cash = { sales: Math.round(b.sales), expenses: Math.round(b.expenses), surplus: Math.round(b.sales - b.expenses) };
      await trackPlan(sid, b.lang || null, async () => {
        await db.session.update({ where: { id: sid }, data: { cash: JSON.stringify(cash) } });
        await db.document.deleteMany({ where: { sessionId: sid, typ: "cashflow", status: "template" } });
        await db.document.create({ data: { sessionId: sid, typ: "cashflow", status: "template", method: "template", confidence: 1, expiresAt: new Date(Date.now() + 365 * 86400_000) } });
      });
      await logEvent({ type: "cashflow_prepared", sessionId: sid, lang: b.lang, channel: "tap", docType: "cashflow" });
      const hi = b.lang !== "en";
      return {
        cash,
        text: hi ? `नकदी-प्रवाह बन गया: हर महीने बचत ${inr(cash.surplus)}। यह आपके तत्परता पैक में जुड़ गया।` : `Cash-flow prepared: monthly surplus ${inr(cash.surplus)}. Added to your readiness pack.`,
        docs: await docsOf(sid, profileOf(await getSession(sid))),
      };
    },
  );

  /* ---------- readiness pack (S3, V9) ---------- */
  const pack = async (req: FastifyRequest, reply: FastifyReply, lang: Lang) => {
    const sid = req.sessionId!;
    const s = await getSession(sid);
    const profile = profileOf(s);
    const c = await db.case.findFirst({ where: { sessionId: sid }, orderBy: { createdAt: "desc" } });
    const pdf = await renderPack({ profile, docs: await docsOf(sid, profile), cash: s?.cash ? JSON.parse(s.cash) : null, kb: kbFromJson(), lang, caseId: c?.id ?? null, sessionId: sid, rulesVersion: RULES_VERSION });
    await trackPlan(sid, lang, () => setFlags(sid, { pack: true }));
    await logEvent({ type: "pack_downloaded", sessionId: sid, lang, channel: "tap", kbIds: ["mudra", "cgtmse", "docs"], kbVersion: kbFromJson().mudra.version });
    await audit({ sessionId: sid, action: "pack", step: "render", result: `PDF ${Math.round(pdf.length / 1024)} KB, rules ${RULES_VERSION}` });
    return reply.header("content-type", "application/pdf").header("content-disposition", `attachment; filename="${packFilename(profile)}"`).send(pdf);
  };
  app.post("/pack", { preHandler: requireSession, schema: { tags: ["app"], summary: "Credit-readiness pack PDF (Hindi font embedded)", security: sessionAuth, body: { type: "object", properties: { lang: S.lang } }, produces: ["application/pdf"] } }, (req, reply) =>
    pack(req, reply, langOf((req.body as { lang?: string } | undefined)?.lang)),
  );
  app.get("/pack.pdf", { preHandler: requireSession, schema: { tags: ["app"], summary: "Same as POST /v1/pack, as a GET for file downloaders", security: sessionAuth, querystring: { type: "object", properties: { lang: S.lang, token: { type: "string" } } }, produces: ["application/pdf"] } }, (req, reply) =>
    pack(req, reply, langOf((req.query as { lang?: string }).lang)),
  );

  /* ---------- handoff (S5, D6, D13) ---------- */
  app.post(
    "/cases",
    { preHandler: [requireSession, rateLimit(10)], schema: { tags: ["app"], summary: "Create a referral case (owner from the vetted directory, SLA, consented context)", security: sessionAuth, body: { type: "object", properties: { question: { type: "string", maxLength: 500 }, lang: S.lang, channel: { type: "string" } } } } },
    async (req) => {
      const b = (req.body || {}) as { question?: string; lang?: Lang; channel?: string };
      const c = await trackPlan(req.sessionId!, b.lang || null, () => createCase(req.sessionId!, b.question || "(asked to talk to a counsellor)", langOf(b.lang), b.channel || "tap"));
      return { case_id: c.caseId, reused: c.reused, card: c.card };
    },
  );

  const caseFor = async (req: FastifyRequest) => {
    const { id } = req.params as { id: string };
    const c = await db.case.findUnique({ where: { id }, include: { messages: { orderBy: { createdAt: "asc" } } } });
    return c && c.sessionId === req.sessionId ? c : null;
  };
  const caseSnapshot = (c: NonNullable<Awaited<ReturnType<typeof caseFor>>>) => ({
    ...caseView(c),
    messages: c.messages.map((m) => ({ id: m.id, sender: m.sender, text: m.text, created_at: m.createdAt.toISOString() })),
  });

  app.get("/cases/:id", { preHandler: requireSession, schema: { tags: ["app"], summary: "This device's case with messages", security: sessionAuth } }, async (req, reply) => {
    const c = await caseFor(req);
    return c ? caseSnapshot(c) : reply.code(404).send({ error: "not_found" });
  });

  app.post(
    "/cases/:id/close",
    { preHandler: [requireSession, rateLimit(20)], schema: { tags: ["app"], summary: "Close the counsellor chat for both sides", security: sessionAuth } },
    async (req, reply) => {
      const c = await caseFor(req);
      if (!c) return reply.code(404).send({ error: "not_found" });
      if (c.status === "closed" || c.status === "resolved") return caseSnapshot(c);
      const u = await db.case.update({ where: { id: c.id }, data: { status: "closed", closedBy: "user", closedAt: new Date() } });
      await logEvent({ type: "case_closed", sessionId: c.sessionId, caseId: c.id, lang: c.lang, channel: "tap", stepKey: "chat_closed" });
      await logEvent({ type: "step_completed", sessionId: c.sessionId, stepKey: "counsellor_session", lang: c.lang, channel: "tap" });
      await audit({ sessionId: c.sessionId, actor: "user", action: "case", step: "close", result: `${c.id} → closed by user` });
      publish(`case:${c.id}`, { kind: "status" });
      publish("cases", { caseId: c.id, status: u.status });
      const fresh = await caseFor(req);
      return fresh ? caseSnapshot(fresh) : caseView(u);
    },
  );

  app.get(
    "/cases/:id/stream",
    { preHandler: requireSession, schema: { tags: ["app"], summary: "SSE: case snapshot, status changes and counsellor messages (event: case | message | ping)", security: sessionAuth } },
    async (req, reply) => {
      const c = await caseFor(req);
      if (!c) return reply.code(404).send({ error: "not_found" });
      const id = c.id;
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
      const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      send("case", caseSnapshot(c));
      const onMsg = async (m: { topic: string; kind?: string; message?: unknown }) => {
        if (m.topic !== `case:${id}`) return;
        if (m.kind === "message") send("message", m.message);
        else {
          const fresh = await db.case.findUnique({ where: { id }, include: { messages: { orderBy: { createdAt: "asc" } } } });
          if (fresh) send("case", caseSnapshot(fresh));
        }
      };
      bus.on("msg", onMsg);
      const ping = setInterval(() => res.write(`event: ping\ndata: {}\n\n`), 15_000);
      req.raw.on("close", () => {
        clearInterval(ping);
        bus.off("msg", onMsg);
      });
    },
  );

  /* ---------- feedback (D16 sampled satisfaction) ---------- */
  app.post(
    "/feedback",
    { preHandler: requireSession, schema: { tags: ["app"], summary: "Satisfaction rating 1–5 after a key journey", security: sessionAuth, body: { type: "object", required: ["rating"], properties: { rating: { type: "integer", minimum: 1, maximum: 5 }, journey: { type: "string", maxLength: 30 }, lang: S.lang } } } },
    async (req) => {
      const b = req.body as { rating: number; journey?: string; lang?: Lang };
      await logEvent({ type: "satisfaction_rating", sessionId: req.sessionId!, lang: b.lang, channel: "tap", rating: b.rating, stepKey: b.journey || null });
      return { ok: true };
    },
  );

  /* ---------- client events ---------- */
  app.post(
    "/events",
    {
      preHandler: [requireSession, rateLimit(60)],
      schema: {
        tags: ["app"],
        summary: "Client events: plan_viewed, reminder_sent, step_completed (manual plan steps), checklist_shown",
        security: sessionAuth,
        body: { type: "object", required: ["type"], properties: { type: { type: "string", enum: ["plan_viewed", "reminder_sent", "step_completed", "checklist_shown"] }, step_key: { type: "string", maxLength: 40 }, lang: S.lang, channel: { type: "string", enum: ["text", "voice", "upload", "tap"] } } },
      },
    },
    async (req, reply) => {
      const sid = req.sessionId!;
      const b = req.body as { type: "plan_viewed" | "reminder_sent" | "step_completed" | "checklist_shown"; step_key?: string; lang?: Lang; channel?: string };
      if (b.type === "step_completed") {
        const flag = MANUAL_STEPS[b.step_key || ""];
        if (!flag) return reply.code(400).send({ error: "not_manual", message: "Only manual plan steps can be completed by the client; others are recorded by the server." });
        await trackPlan(sid, b.lang || null, () => setFlags(sid, { [flag]: true }));
        return { ok: true, plan: derivePlan(await journeyOf(sid)) };
      }
      await logEvent({ type: b.type, sessionId: sid, lang: b.lang, channel: b.channel || "tap", stepKey: b.step_key || null });
      return { ok: true };
    },
  );
}

/** Trust the file's bytes over the declared type: phones send odd or missing mimetypes for PDFs and HEIC. */
export function sniffMime(buf: Buffer, declared?: string, filename?: string): string | null {
  const head = buf.subarray(0, 16);
  if (head.subarray(0, 5).toString("latin1") === "%PDF-" || buf.subarray(0, 1024).toString("latin1").includes("%PDF-")) return "application/pdf";
  if (head[0] === 0xff && head[1] === 0xd8) return "image/jpeg";
  if (head[0] === 0x89 && head.subarray(1, 4).toString("latin1") === "PNG") return "image/png";
  if (head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (head.subarray(4, 8).toString("latin1") === "ftyp" && /heic|heix|mif1|heif/.test(head.subarray(8, 12).toString("latin1"))) return "image/heic";
  const d = (declared || "").toLowerCase();
  if (/^image\/(jpeg|png|webp|heic|heif)$|^application\/pdf$/.test(d)) return d;
  if (/\.pdf$/i.test(filename || "")) return "application/pdf";
  return null;
}
