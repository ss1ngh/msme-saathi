/** Dashboard endpoints (/v1), role "dashboard": x-api-key or a dashboard JWT. See DATA_CONTRACT.md. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db";
import { HOSTING_REGION, env } from "../env";
import { llmStatus } from "../providers/llm";
import { ocrStatus } from "../providers/ocr";
import { speechStatus } from "../providers/speech";
import { requireDashboard, requireSession, verifySessionToken } from "../server/auth";
import { bus, publish } from "../server/bus";
import { audit, logEvent, toContract } from "../server/events";
import { metrics } from "../server/metrics";
import { caseView } from "../server/state";
import { sessionState } from "./app";
import { S, dashAuth, sessionAuth } from "./schemas";
import { CONFIDENCE_GATE, DIRECTORY_VERSION, KB_LIST, RULES_VERSION, capabilities, contentSetVersion, kbFromJson } from "@saathi/shared";

const dateQ = (v: unknown) => {
  if (!v) return undefined;
  const d = new Date(String(v));
  return isNaN(d.getTime()) ? undefined : d;
};

/** Start of the current calendar day in IST (UTC+5:30, no DST). */
export function startOfDayIST(now: Date): Date {
  const istMs = now.getTime() + 330 * 60_000;
  const ist = new Date(istMs);
  const utcMidnight = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
  return new Date(utcMidnight - 330 * 60_000);
}

export function systemInfo() {
  return {
    api_version: "v1",
    build: env("BUILD_ID", "dev"),
    hosting_region: HOSTING_REGION,
    data_residency: "All data stored in the database and upload store of this deployment. Configure an India region for production.",
    llm: llmStatus(),
    speech: speechStatus(),
    ocr: ocrStatus(),
    confidence_gate: CONFIDENCE_GATE,
    content: { version: contentSetVersion(kbFromJson()), items: KB_LIST.length, needs_verification: KB_LIST.filter((k) => k.needs_verification).length },
    rules_version: RULES_VERSION,
    referral_directory_version: DIRECTORY_VERSION,
    demo_mode: env("DEMO_MODE", "true") === "true",
  };
}

function csvEscape(v: unknown) {
  if (v == null) return "";
  const s = Array.isArray(v) ? v.join(";") : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function toCsv(rows: Record<string, unknown>[]) {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  return [cols.join(","), ...rows.map((r) => cols.map((c) => csvEscape(r[c])).join(","))].join("\n");
}

export default async function dashboardRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireDashboard };

  app.get(
    "/events",
    {
      ...auth,
      schema: {
        tags: ["dashboard"],
        summary: "Event log (paged, oldest first after `since`)",
        security: dashAuth,
        querystring: { type: "object", properties: { since: { type: "string" }, until: { type: "string" }, type: { type: "string" }, partner: S.partner, session_id: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 5000 } } },
        response: { 200: { type: "object", properties: { events: { type: "array", items: S.event }, next_since: { type: ["string", "null"] } } } },
      },
    },
    async (req) => {
      const q = req.query as Record<string, string>;
      const since = dateQ(q.since);
      const until = dateQ(q.until);
      const limit = Math.min(5000, Number(q.limit) || 1000);
      const rows = await db.event.findMany({
        where: {
          ...(since || until ? { ts: { ...(since ? { gt: since } : {}), ...(until ? { lte: until } : {}) } } : {}),
          ...(q.type ? { type: { in: q.type.split(",") } } : {}),
          ...(q.partner ? { partnerChannel: q.partner } : {}),
          ...(q.session_id ? { sessionId: q.session_id } : {}),
        },
        orderBy: { ts: "asc" },
        take: limit,
      });
      return { events: rows.map(toContract), next_since: rows.length === limit ? rows[rows.length - 1].ts.toISOString() : null };
    },
  );

  app.get("/metrics", { ...auth, schema: { tags: ["dashboard"], summary: "All D16 KPIs, overall, by partner channel and by date", security: dashAuth, querystring: { type: "object", properties: { since: { type: "string" }, until: { type: "string" }, partner: S.partner } } } }, async (req) => {
    const q = req.query as Record<string, string>;
    return metrics({ since: dateQ(q.since), until: dateQ(q.until), partner: q.partner || undefined });
  });

  app.get("/totals", { ...auth, schema: { tags: ["dashboard"], summary: "Programme totals computed in the database: users, active users (5 min / since IST midnight), documents uploaded, conversations", security: dashAuth } }, async () => {
    const now = new Date();
    const [users, activeLast5Min, activeSinceIstMidnight, documentsUploaded, conversations] = await Promise.all([
      db.session.count(),
      db.session.count({ where: { lastSeenAt: { gte: new Date(now.getTime() - 5 * 60_000) } } }),
      db.session.count({ where: { lastSeenAt: { gte: startOfDayIST(now) } } }),
      db.document.count({ where: { NOT: { typ: "cashflow", status: "template" } } }),
      db.session.count({ where: { messages: { some: {} } } }),
    ]);
    return {
      generated_at: now.toISOString(),
      totals: {
        users,
        active_last_5_min: activeLast5Min,
        active_since_midnight_ist: activeSinceIstMidnight,
        documents_uploaded: documentsUploaded,
        conversations,
      },
    };
  });

  app.get("/sessions", { ...auth, schema: { tags: ["dashboard"], summary: "Sessions with profile name, last seen, counts (paginated)", security: dashAuth, querystring: { type: "object", properties: { partner: S.partner, limit: { type: "integer" }, page: { type: "integer", minimum: 1 }, page_size: { type: "integer", minimum: 1, maximum: 1000 }, since: { type: "string" } } } } }, async (req) => {
    const q = req.query as Record<string, string>;
    const page = Math.max(1, Number(q.page) || 1);
    const pageSize = Math.min(1000, Math.max(1, Number(q.page_size) || Number(q.limit) || 200));
    const where = { ...(q.partner ? { partner: q.partner } : {}), ...(dateQ(q.since) ? { createdAt: { gte: dateQ(q.since) } } : {}) };
    const [total, rows] = await Promise.all([
      db.session.count({ where }),
      db.session.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { profile: { select: { name: true, stage: true, sector: true, district: true, udyam: true } }, _count: { select: { messages: true, documents: true, cases: true } }, consents: { select: { withdrawnAt: true } } },
      }),
    ]);
    return {
      sessions: rows.map((s) => {
        const consentActive = s.consents.some((c) => c.withdrawnAt === null);
        return {
          id: s.id,
          created_at: s.createdAt.toISOString(),
          last_seen_at: s.lastSeenAt.toISOString(),
          lang: s.lang,
          partner_channel: s.partner,
          source: s.source,
          consent_active: consentActive,
          data_deleted: !consentActive && s.consents.length > 0,
          profile: s.profile ? { ...s.profile, district: s.profile.district.split(",")[0].trim() } : null,
          counts: s._count,
        };
      }),
      total,
      page,
      page_size: pageSize,
      total_pages: Math.ceil(total / pageSize),
    };
  });

  app.get("/sessions/:id", { ...auth, schema: { tags: ["dashboard"], summary: "One session: profile, conversation, masked documents, plan, cases. Pass ?open=1 when a counsellor opens the session so the audit log records it once, not on every poll.", security: dashAuth, querystring: { type: "object", properties: { open: { type: "string" } } } } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const st = await sessionState(id);
    if (!st) return reply.code(404).send({ error: "not_found" });
    const [messages, documents, consents, session] = await Promise.all([
      db.message.findMany({ where: { sessionId: id }, orderBy: { createdAt: "asc" } }),
      db.document.findMany({ where: { sessionId: id }, orderBy: { createdAt: "asc" } }),
      db.consent.findMany({ where: { sessionId: id }, select: { withdrawnAt: true } }),
      db.session.findUnique({ where: { id }, select: { lastSeenAt: true } }),
    ]);
    const consentActive = consents.some((c) => c.withdrawnAt === null);
    if ((req.query as Record<string, string>).open === "1") {
      await audit({ actor: req.actor, action: "dashboard", step: "view_session", result: id, sessionId: id });
    }
    return {
      ...st,
      data_deleted: !consentActive && consents.length > 0,
      last_seen_at: session?.lastSeenAt.toISOString() ?? null,
      conversation: messages.map((m) => ({ id: m.id, role: m.role, text: m.text, channel: m.channel, lang: m.lang, intent: m.intent, decision: m.decision, payload: m.payload ? JSON.parse(m.payload) : null, created_at: m.createdAt.toISOString() })),
      // Only accepted (recognised) documents belong on the dashboard.
      documents: documents
        .filter((d) => d.status === "recognised")
        .map((d) => ({ id: d.id, type: d.typ, status: d.status, method: d.method, confidence: d.confidence, masked_fields: JSON.parse(d.maskedFields), mime: d.mime, size_bytes: d.sizeBytes, file_stored: !!d.filePath, created_at: d.createdAt.toISOString(), expires_at: d.expiresAt.toISOString() })),
    };
  });

  app.get("/cases", { ...auth, schema: { tags: ["dashboard"], summary: "Referral cases", security: dashAuth, querystring: { type: "object", properties: { status: { type: "string" }, partner: S.partner } } } }, async (req) => {
    const q = req.query as Record<string, string>;
    const rows = await db.case.findMany({
      where: { ...(q.status ? { status: { in: q.status.split(",") } } : {}), ...(q.partner ? { partner: q.partner } : {}) },
      orderBy: { createdAt: "desc" },
      take: 500,
      include: { messages: { orderBy: { createdAt: "asc" } } },
    });
    return { cases: rows.map((c) => ({ ...caseView(c), messages: c.messages.map((m) => ({ id: m.id, sender: m.sender, text: m.text, created_at: m.createdAt.toISOString() })) })) };
  });

  app.patch(
    "/cases/:id",
    {
      ...auth,
      schema: {
        tags: ["dashboard"],
        summary: "Accept, assign or close a case (pushed to the app live)",
        security: dashAuth,
        body: { type: "object", required: ["action"], properties: { action: { type: "string", enum: ["accept", "assign", "close", "close_chat"] }, counsellor: { type: "string", maxLength: 80 }, owner_id: { type: "string" } } },
      },
    },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const b = req.body as { action: "accept" | "assign" | "close" | "close_chat"; counsellor?: string; owner_id?: string };
      const c = await db.case.findUnique({ where: { id } });
      if (!c) return reply.code(404).send({ error: "not_found" });
      let data: Record<string, unknown> = {};
      if (b.action === "accept") data = { status: "in_progress", acceptedAt: c.acceptedAt ?? new Date(), counsellor: b.counsellor || c.counsellor || c.ownerName };
      if (b.action === "assign") data = { counsellor: b.counsellor || c.counsellor, ...(b.owner_id ? { ownerId: b.owner_id } : {}) };
      if (b.action === "close") data = { status: "resolved", closedAt: new Date() };
      if (b.action === "close_chat") data = { status: "closed", closedBy: "counsellor", closedAt: new Date() };
      const u = await db.case.update({ where: { id }, data });
      if (b.action === "accept" && c.status === "open") await logEvent({ type: "case_accepted", sessionId: c.sessionId, caseId: id, lang: c.lang, channel: "tap" });
      if (b.action === "close_chat" && c.status !== "closed") {
        await logEvent({ type: "case_closed", sessionId: c.sessionId, caseId: id, lang: c.lang, channel: "tap", stepKey: "chat_closed" });
        await logEvent({ type: "step_completed", sessionId: c.sessionId, stepKey: "counsellor_session", lang: c.lang, channel: "tap" });
      }
      if (b.action === "close" && c.status !== "resolved") {
        await logEvent({ type: "case_closed", sessionId: c.sessionId, caseId: id, lang: c.lang, channel: "tap", stepKey: "chat_closed" });
        await logEvent({ type: "step_completed", sessionId: c.sessionId, stepKey: "counsellor_session", lang: c.lang, channel: "tap" });
      }
      await audit({ sessionId: c.sessionId, actor: req.actor, action: "case", step: b.action, result: `${id} → ${u.status}${u.counsellor ? " · " + u.counsellor : ""}` });
      publish(`case:${id}`, { kind: "status" });
      publish("cases", { caseId: id, status: u.status });
      return caseView(u);
    },
  );

  app.delete(
    "/cases/:id",
    { ...auth, schema: { tags: ["dashboard"], summary: "Delete a case and its escalation records", security: dashAuth } },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const c = await db.case.findUnique({ where: { id } });
      if (!c) return reply.code(404).send({ error: "not_found" });
      await db.$transaction([
        db.caseMessage.deleteMany({ where: { caseId: id } }),
        db.event.deleteMany({ where: { caseId: id } }),
        db.case.delete({ where: { id } }),
      ]);
      await audit({ sessionId: c.sessionId, actor: req.actor, action: "case", step: "delete", result: id });
      publish(`case:${id}`, { kind: "status" });
      publish("cases", { caseId: id, deleted: true });
      return { ok: true, id };
    },
  );

  /* Case messages: dual auth. Dashboard key/JWT → counsellor; device token → user. */
  app.post(
    "/cases/:id/messages",
    {
      preHandler: async (req: FastifyRequest, reply: FastifyReply) => {
        const h = req.headers.authorization || "";
        if (req.headers["x-api-key"] || (h.startsWith("Bearer ") && h.split(".").length === 3)) return requireDashboard(req, reply);
        if (verifySessionToken(h.startsWith("Bearer ") ? h.slice(7) : "")) return requireSession(req, reply);
        return requireDashboard(req, reply);
      },
      schema: {
        tags: ["app", "dashboard"],
        summary: "Post a message on a case. From the app: sender=user. From the dashboard: sender=counsellor (pushed to the app via SSE)",
        security: [...sessionAuth, ...dashAuth],
        body: { type: "object", required: ["text"], properties: { text: { type: "string", minLength: 1, maxLength: 2000 }, counsellor: { type: "string", maxLength: 80 } } },
      },
    },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const b = req.body as { text: string; counsellor?: string };
      const c = await db.case.findUnique({ where: { id } });
      const isUser = req.actor === "user";
      if (!c || (isUser && c.sessionId !== req.sessionId)) return reply.code(404).send({ error: "not_found" });
      if (c.status === "resolved" || c.status === "closed") return reply.code(409).send({ error: "case_closed" });
      if (!isUser && c.status === "open") {
        await db.case.update({ where: { id }, data: { status: "in_progress", acceptedAt: new Date(), counsellor: b.counsellor || c.counsellor || c.ownerName } });
        await logEvent({ type: "case_accepted", sessionId: c.sessionId, caseId: id, lang: c.lang, channel: "tap" });
        publish(`case:${id}`, { kind: "status" });
      }
      const m = await db.caseMessage.create({ data: { caseId: id, sender: isUser ? "user" : "counsellor", text: b.text.trim() } });
      if (!isUser) await logEvent({ type: "counsellor_message", sessionId: c.sessionId, caseId: id, lang: c.lang, channel: "text" });
      await audit({ sessionId: c.sessionId, actor: req.actor, action: "case", step: "message", result: `${id}: ${isUser ? "user" : "counsellor"} message (${b.text.length} chars)` });
      const msg = { id: m.id, sender: m.sender, text: m.text, created_at: m.createdAt.toISOString(), counsellor: isUser ? null : b.counsellor || c.counsellor || c.ownerName };
      publish(`case:${id}`, { kind: "message", message: msg });
      publish("cases", { caseId: id, message: true });
      return msg;
    },
  );

  app.get("/stream", { ...auth, schema: { tags: ["dashboard"], summary: "SSE of all new events (event: event) and case changes (event: case)", security: dashAuth } }, async (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no", "access-control-allow-origin": "*" });
    res.write(`event: hello\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`);
    const onMsg = (m: { topic: string; event?: unknown; caseId?: string; status?: string }) => {
      if (m.topic === "events" && m.event) res.write(`event: event\ndata: ${JSON.stringify(m.event)}\n\n`);
      if (m.topic === "cases") res.write(`event: case\ndata: ${JSON.stringify({ case_id: m.caseId, status: m.status ?? null })}\n\n`);
    };
    bus.on("msg", onMsg);
    const ping = setInterval(() => res.write(`event: ping\ndata: {}\n\n`), 15_000);
    req.raw.on("close", () => {
      clearInterval(ping);
      bus.off("msg", onMsg);
    });
  });

  app.get("/audit", { ...auth, schema: { tags: ["dashboard"], summary: "Audit log: every pipeline step, consent change, document and staff action with content version", security: dashAuth, querystring: { type: "object", properties: { session_id: { type: "string" }, since: { type: "string" }, action: { type: "string" }, limit: { type: "integer" } } } } }, async (req) => {
    const q = req.query as Record<string, string>;
    const rows = await db.audit.findMany({
      where: { ...(q.session_id ? { sessionId: q.session_id } : {}), ...(q.action ? { action: q.action } : {}), ...(dateQ(q.since) ? { ts: { gt: dateQ(q.since) } } : {}) },
      orderBy: { ts: "desc" },
      take: Math.min(5000, Number(q.limit) || 500),
    });
    return { audit: rows.map((r) => ({ id: r.id, ts: r.ts.toISOString(), session_id: r.sessionId, actor: r.actor, action: r.action, step: r.step, result: r.result, ok: r.ok, kb_version: r.kbVersion, rules_version: r.rules, request_id: r.requestId })) };
  });

  app.get(
    "/export",
    { ...auth, schema: { tags: ["dashboard"], summary: "Full export (SIDBI data ownership and exit). JSON: everything. CSV: one table, chosen by ?table=", security: dashAuth, querystring: { type: "object", properties: { format: { type: "string", enum: ["json", "csv"] }, table: { type: "string", enum: ["events", "sessions", "cases", "audit", "consents", "documents"] } } } } },
    async (req, reply) => {
      const q = req.query as { format?: string; table?: string };
      const [events, sessions, cases, caseMessages, auditRows, consents, documents, profiles, messages] = await Promise.all([
        db.event.findMany({ orderBy: { ts: "asc" } }),
        db.session.findMany({ orderBy: { createdAt: "asc" } }),
        db.case.findMany({ orderBy: { createdAt: "asc" } }),
        db.caseMessage.findMany({ orderBy: { createdAt: "asc" } }),
        db.audit.findMany({ orderBy: { ts: "asc" } }),
        db.consent.findMany({ orderBy: { grantedAt: "asc" } }),
        db.document.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, sessionId: true, typ: true, status: true, method: true, confidence: true, maskedFields: true, mime: true, sizeBytes: true, createdAt: true, expiresAt: true } }),
        db.profile.findMany(),
        db.message.findMany({ orderBy: { createdAt: "asc" } }),
      ]);
      await audit({ actor: req.actor, action: "export", step: q.format || "json", result: `${events.length} events, ${sessions.length} sessions, ${cases.length} cases` });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      if (q.format === "csv") {
        const table = q.table || "events";
        const rows: Record<string, unknown>[] =
          table === "events"
            ? events.map((e) => toContract(e) as unknown as Record<string, unknown>)
            : table === "sessions"
              ? sessions.map((s) => ({ id: s.id, created_at: s.createdAt.toISOString(), lang: s.lang, partner_channel: s.partner, source: s.source }))
              : table === "cases"
                ? cases.map((c) => ({ ...caseView(c), context: JSON.stringify(caseView(c).context), owner: caseView(c).owner.role }))
                : table === "consents"
                  ? consents.map((c) => ({ id: c.id, session_id: c.sessionId, purpose: c.purpose, version: c.version, lang: c.lang, reminders: c.reminders, granted_at: c.grantedAt.toISOString(), withdrawn_at: c.withdrawnAt?.toISOString() ?? "" }))
                  : table === "documents"
                    ? documents.map((d) => ({ id: d.id, session_id: d.sessionId, type: d.typ, status: d.status, method: d.method, confidence: d.confidence, masked_fields: d.maskedFields, created_at: d.createdAt.toISOString() }))
                    : auditRows.map((a) => ({ id: a.id, ts: a.ts.toISOString(), session_id: a.sessionId, actor: a.actor, action: a.action, step: a.step, result: a.result, ok: a.ok, kb_version: a.kbVersion }));
        return reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="saathi_${table}_${stamp}.csv"`).send(toCsv(rows));
      }
      return reply.header("content-disposition", `attachment; filename="saathi_export_${stamp}.json"`).send({
        exported_at: new Date().toISOString(),
        schema: "msme-saathi-export/v1 (see DATA_CONTRACT.md)",
        content: KB_LIST,
        events: events.map(toContract),
        sessions,
        profiles,
        consents,
        documents,
        messages,
        cases,
        case_messages: caseMessages,
        audit: auditRows,
      });
    },
  );

  app.get("/content", { ...auth, schema: { tags: ["dashboard"], summary: "Approved KB items with versions and verification status", security: dashAuth } }, async () => ({ version: contentSetVersion(kbFromJson()), rules_version: RULES_VERSION, items: KB_LIST }));
  app.get("/system", { ...auth, schema: { tags: ["dashboard"], summary: "Active providers, model names, hosting region", security: dashAuth } }, async () => systemInfo());
  app.get("/capabilities", { schema: { tags: ["public"], summary: "Capability status: live / pilot / planned (S7)" } }, async () => capabilities);
}
