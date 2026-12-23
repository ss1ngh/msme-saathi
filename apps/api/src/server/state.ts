/** Session state helpers: profile, journey flags, documents, cases. */
import { db } from "../db";
import { publish } from "./bus";
import { audit, logEvent } from "./events";
import { removeFile } from "./crypto";
import { PERSONAS, derivePlan, docKeys, docsState, pickCounsellor, type Card, type DocsState, type JourneyFlags, type JourneyState, type Lang, type Profile } from "@saathi/shared";

export const DEFAULT_PROFILE: Profile = { name: "", stage: "existing", sector: "handloom", district: "Varanasi, Uttar Pradesh", udyam: "yes", turn: "near40", goal: "500000" };

export async function getSession(id: string) {
  return db.session.findUnique({ where: { id }, include: { profile: true } });
}
export type SessionRow = NonNullable<Awaited<ReturnType<typeof getSession>>>;

export function profileOf(s: { profile: Profile | null } | null): Profile {
  const p = s?.profile;
  if (!p) return DEFAULT_PROFILE;
  return { name: p.name, stage: p.stage, sector: p.sector, district: p.district, udyam: p.udyam, turn: p.turn, goal: p.goal };
}

export function flagsOf(s: { flags: string } | null): JourneyFlags {
  try {
    return s ? (JSON.parse(s.flags) as JourneyFlags) : {};
  } catch {
    return {};
  }
}

export async function setFlags(sessionId: string, patch: JourneyFlags) {
  const s = await db.session.findUnique({ where: { id: sessionId }, select: { flags: true } });
  const next = { ...flagsOf(s), ...patch };
  await db.session.update({ where: { id: sessionId }, data: { flags: JSON.stringify(next) } });
  return next;
}

export async function docsOf(sessionId: string, p: Profile): Promise<DocsState> {
  const rows = await db.document.findMany({ where: { sessionId, status: { in: ["recognised", "template"] } }, select: { typ: true } });
  return docsState(p, rows.map((r) => r.typ));
}

export async function journeyOf(sessionId: string): Promise<JourneyState> {
  const s = await getSession(sessionId);
  const profile = profileOf(s);
  const c = await db.case.findFirst({ where: { sessionId }, orderBy: { createdAt: "desc" } });
  return { profileDone: !!s?.profile, profile, flags: flagsOf(s), docs: await docsOf(sessionId, profile), caseId: c?.id ?? null, caseStatus: c?.status ?? null };
}

/** Emits step_completed for plan items that became done because of a server-side change. */
export async function trackPlan<T>(sessionId: string, lang: string | null, fn: () => Promise<T>): Promise<T> {
  const before = derivePlan(await journeyOf(sessionId));
  const out = await fn();
  const after = derivePlan(await journeyOf(sessionId));
  const was = new Set(before.filter((i) => i.status === "done").map((i) => i.key));
  for (const i of after) if (i.status === "done" && !was.has(i.key)) await logEvent({ type: "step_completed", sessionId, lang, channel: "tap", stepKey: i.key });
  return out;
}

/** Delete uploads after expiry (24 h in demo mode). */
export async function purgeExpired() {
  const old = await db.document.findMany({ where: { expiresAt: { lt: new Date() }, filePath: { not: null } } });
  for (const d of old) {
    removeFile(d.filePath);
    await db.document.update({ where: { id: d.id }, data: { filePath: null } });
  }
  return old.length;
}

/** Consent withdrawn: delete profile, documents (and files), conversation, cases' context. Events stay (they hold no personal data). */
export async function deletePersonalData(sessionId: string) {
  const docs = await db.document.findMany({ where: { sessionId } });
  docs.forEach((d) => removeFile(d.filePath));
  await db.$transaction([
    db.financialPeriod.deleteMany({ where: { sessionId } }),
    db.riskSnapshot.deleteMany({ where: { sessionId } }),
    db.documentExtraction.deleteMany({ where: { sessionId } }),
    db.document.deleteMany({ where: { sessionId } }),
    db.profile.deleteMany({ where: { sessionId } }),
    db.message.deleteMany({ where: { sessionId } }),
    db.case.updateMany({ where: { sessionId }, data: { context: "{}", question: "[deleted on consent withdrawal]" } }),
    db.caseMessage.deleteMany({ where: { case: { sessionId } } }),
    db.session.update({ where: { id: sessionId }, data: { flags: "{}", cash: null } }),
  ]);
  return { documents: docs.length };
}

/* ---------------- cases (S5, D6, D13) ---------------- */
function addWorkingDays(d: Date, n: number) {
  const x = new Date(d);
  while (n > 0) {
    x.setDate(x.getDate() + 1);
    if (x.getDay() !== 0 && x.getDay() !== 6) n--;
  }
  return x;
}

async function newCaseId(): Promise<string> {
  for (;;) {
    const id = "SAA-2026-" + String(Math.floor(10000 + Math.random() * 89999));
    if (!(await db.case.findUnique({ where: { id } }))) return id;
  }
}

export function referralCard(c: { id: string; owner: string; sla: string; lang: string }, role: { en: string; hi: string }, sla: { en: string; hi: string }): Card {
  return {
    type: "referral",
    caseId: c.id,
    owner: role,
    context: { en: "Profile + credit checklist (consented)", hi: "प्रोफ़ाइल + ऋण चेकलिस्ट (सहमति से)" },
    sla,
  };
}

export async function createCase(sessionId: string, question: string, lang: Lang, channel: string) {
  const s = await getSession(sessionId);
  const p = profileOf(s);
  const who = pickCounsellor(p, s?.partner || "A", lang);
  const docs = await docsOf(sessionId, p);
  const keys = docKeys(p);
  const caseId = await newCaseId();
  const context = {
    stage: p.stage,
    sector: p.sector,
    district: p.district,
    udyam: p.udyam,
    turn: p.turn,
    goal: p.goal,
    name: p.name, // consented: shared only with the assigned counsellor, never in events
    docsReady: keys.filter((k) => docs[k]),
    docsMissing: keys.filter((k) => !docs[k]),
  };
  const c = await db.case.create({
    data: {
      id: caseId,
      sessionId,
      lang,
      question: question.slice(0, 500),
      ownerId: who.id,
      owner: who.role.en,
      ownerName: who.name,
      sla: who.sla.en,
      slaDue: addWorkingDays(new Date(), who.slaDays),
      context: JSON.stringify(context),
      partner: s?.partner || "A",
    },
  });
  await logEvent({ type: "case_created", sessionId, lang, channel, caseId, decision: "handoff", intent: "human_request" });
  await audit({ sessionId, action: "case", step: "create", result: `${caseId} → ${who.id} (${who.role.en}), SLA ${who.sla.en}` });
  publish("cases", { caseId, status: "open" });
  return { caseId, reused: false, card: referralCard(c, who.role, who.sla) };
}

export function caseView(c: { id: string; status: string; lang: string; question: string; owner: string; ownerName: string; ownerId: string; sla: string; slaDue: Date; context: string; counsellor: string | null; closedBy?: string | null; partner: string; createdAt: Date; acceptedAt: Date | null; closedAt: Date | null; sessionId: string }) {
  let context: Record<string, unknown> = {};
  try {
    context = JSON.parse(c.context);
  } catch {}
  return {
    id: c.id,
    session_id: c.sessionId,
    status: c.status,
    lang: c.lang,
    question: c.question,
    owner: { id: c.ownerId, role: c.owner, name: c.ownerName },
    counsellor: c.counsellor,
    closed_by: c.closedBy ?? null,
    sla: c.sla,
    sla_due: c.slaDue.toISOString(),
    partner_channel: c.partner,
    context,
    created_at: c.createdAt.toISOString(),
    accepted_at: c.acceptedAt?.toISOString() ?? null,
    closed_at: c.closedAt?.toISOString() ?? null,
  };
}
