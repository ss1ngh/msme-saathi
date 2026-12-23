/**
 * Two kinds of caller:
 *  - the app: a device session token from POST /v1/sessions (Authorization: Bearer <token>). Stateless HMAC,
 *    no secrets in the APK. `?token=` is accepted for downloads and SSE where headers are awkward.
 *  - the dashboard (role "dashboard"): `x-api-key: DASHBOARD_API_KEY`, or `Authorization: Bearer <JWT>` signed HS256
 *    with DASHBOARD_JWT_SECRET and carrying {"role":"dashboard"}.
 */
import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db";
import { env } from "../env";

declare module "fastify" {
  interface FastifyRequest {
    sessionId?: string;
    actor?: string;
  }
}

const SECRET = env("SESSION_SECRET") || "dev-only-secret-change-me";
if (!env("SESSION_SECRET")) console.warn("[auth] SESSION_SECRET not set: using a development secret. Set it before any real deployment.");

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const sign = (s: string, key = SECRET) => crypto.createHmac("sha256", key).update(s).digest("base64url");

export function newSessionId() {
  return "s_" + crypto.randomBytes(12).toString("base64url");
}
export function sessionToken(id: string) {
  return `${id}.${sign("session:" + id)}`;
}
export function verifySessionToken(tok: string | undefined | null): string | null {
  if (!tok) return null;
  const i = tok.lastIndexOf(".");
  if (i < 0) return null;
  const id = tok.slice(0, i);
  const sig = tok.slice(i + 1);
  const want = sign("session:" + id);
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  return /^s_[A-Za-z0-9_-]{8,40}$/.test(id) ? id : null;
}

function bearer(req: FastifyRequest): string | null {
  const h = req.headers.authorization || "";
  if (h.startsWith("Bearer ")) return h.slice(7).trim();
  const q = (req.query as Record<string, string> | undefined)?.token;
  return q || null;
}

export async function requireSession(req: FastifyRequest, reply: FastifyReply) {
  const id = verifySessionToken(bearer(req));
  if (!id) return reply.code(401).send({ error: "invalid_session", message: "Missing or invalid session token. Call POST /v1/sessions." });
  req.sessionId = id;
  req.actor = "user";
  // Any authenticated app request counts as activity for "active users" on the dashboard.
  await db.session.updateMany({ where: { id }, data: { lastSeenAt: new Date() } });
}

/* ---------- dashboard ---------- */
export function signDashboardJwt(claims: Record<string, unknown>, ttlSec = 8 * 3600) {
  const secret = env("DASHBOARD_JWT_SECRET");
  if (!secret) throw new Error("DASHBOARD_JWT_SECRET not set");
  const head = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64u(JSON.stringify({ role: "dashboard", iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + ttlSec, ...claims }));
  return `${head}.${body}.${sign(`${head}.${body}`, secret)}`;
}

function verifyJwt(tok: string): Record<string, unknown> | null {
  const secret = env("DASHBOARD_JWT_SECRET");
  const parts = tok.split(".");
  if (!secret || parts.length !== 3) return null;
  const want = sign(`${parts[0]}.${parts[1]}`, secret);
  if (want.length !== parts[2].length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(parts[2]))) return null;
  try {
    const head = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    if (head.alg !== "HS256") return null;
    const c = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    if (c.exp && c.exp < Date.now() / 1000) return null;
    return c;
  } catch {
    return null;
  }
}

export function dashboardKey() {
  return env("DASHBOARD_API_KEY") || "dev-dashboard-key";
}
if (!env("DASHBOARD_API_KEY")) console.warn("[auth] DASHBOARD_API_KEY not set: dashboard endpoints accept 'dev-dashboard-key'.");

export async function requireDashboard(req: FastifyRequest, reply: FastifyReply) {
  const key = String(req.headers["x-api-key"] || (req.query as Record<string, string> | undefined)?.api_key || "");
  const want = dashboardKey();
  if (key && key.length === want.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(want))) {
    req.actor = "dashboard:api-key";
    return;
  }
  const tok = bearer(req);
  const c = tok ? verifyJwt(tok) : null;
  if (c && c.role === "dashboard") {
    req.actor = "dashboard:" + String(c.sub || "jwt");
    return;
  }
  return reply.code(401).send({ error: "unauthorised", message: "Dashboard endpoints need x-api-key or a dashboard JWT." });
}
