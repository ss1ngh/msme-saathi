/** D16 KPIs, computed from the event table (single source of truth). Grouped overall, by partner channel and by date. */
import { db } from "../db";
import type { Event } from "@prisma/client";

function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);

export function kpis(ev: Event[]) {
  const sessions = (t: string, f: (e: Event) => boolean = () => true) => new Set(ev.filter((e) => e.type === t && f(e)).map((e) => e.sessionId)).size;
  const count = (t: string, f: (e: Event) => boolean = () => true) => ev.filter((e) => e.type === t && f(e)).length;
  const queries = ev.filter((e) => e.type === "query");
  const answers = ev.filter((e) => e.type === "answer");

  // Time to next action: gaps between consecutive progress events (profile, steps) per session, in minutes.
  const bySession = new Map<string, number[]>();
  for (const e of ev) {
    if (!e.sessionId || (e.type !== "step_completed" && e.type !== "profile_completed")) continue;
    (bySession.get(e.sessionId) || bySession.set(e.sessionId, []).get(e.sessionId)!).push(e.ts.getTime());
  }
  const gaps: number[] = [];
  for (const ts of bySession.values()) {
    ts.sort((a, b) => a - b);
    for (let i = 1; i < ts.length; i++) gaps.push((ts[i] - ts[i - 1]) / 60000);
  }
  const profiled = new Set(ev.filter((e) => e.type === "profile_completed").map((e) => e.sessionId));
  const advised = new Set(ev.filter((e) => e.type === "step_completed" && e.stepKey !== "profile" && profiled.has(e.sessionId)).map((e) => e.sessionId));
  const ratings = ev.filter((e) => e.type === "satisfaction_rating" && e.rating != null).map((e) => e.rating!);
  const dist: Record<string, number> = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
  ratings.forEach((r) => (dist[String(r)] = (dist[String(r)] || 0) + 1));
  const lat = answers.map((e) => e.latencyMs).filter((x): x is number => x != null).sort((a, b) => a - b);

  return {
    sessions: new Set(ev.filter((e) => e.type === "session_start").map((e) => e.sessionId)).size,
    consenting_msmes: sessions("consent_given"),
    consents_withdrawn: sessions("consent_withdrawn"),
    profiles_completed: sessions("profile_completed"),
    compliance_checklists: count("checklist_shown", (e) => e.stepKey === "compliance"),
    credit_checklists: count("checklist_shown", (e) => e.stepKey === "credit"),
    credit_readiness_packs: count("pack_downloaded"),
    referrals: count("case_created"),
    referrals_accepted: count("case_accepted"),
    referrals_closed: count("case_closed"),
    time_to_next_action_median_min: median(gaps) == null ? null : Math.round(median(gaps)! * 10) / 10,
    pct_taking_advised_step: pct(advised.size, profiled.size),
    satisfaction: { n: ratings.length, avg: ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) / 100 : null, distribution: dist },
    queries: queries.length,
    voice_share_pct: pct(queries.filter((e) => e.channel === "voice").length, queries.length),
    hindi_share_pct: pct(queries.filter((e) => e.lang === "hi").length, queries.length),
    guardrail_blocks: count("guardrail_block"),
    documents_uploaded: count("document_uploaded"),
    documents_recognised: count("document_recognised"),
    cashflows_prepared: count("cashflow_prepared"),
    steps_completed: count("step_completed"),
    reminders_sent: count("reminder_sent"),
    answer_latency_p50_ms: lat.length ? lat[Math.floor(lat.length * 0.5)] : null,
    answer_latency_p95_ms: lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))] : null,
    decisions: answers.reduce<Record<string, number>>((m, e) => ((m[e.decision || "unknown"] = (m[e.decision || "unknown"] || 0) + 1), m), {}),
    intents: answers.reduce<Record<string, number>>((m, e) => ((m[e.intent || "unknown"] = (m[e.intent || "unknown"] || 0) + 1), m), {}),
  };
}

export async function metrics(opts: { since?: Date; until?: Date; partner?: string }) {
  const where: Record<string, unknown> = {};
  if (opts.since || opts.until) where.ts = { ...(opts.since ? { gte: opts.since } : {}), ...(opts.until ? { lte: opts.until } : {}) };
  if (opts.partner) where.partnerChannel = opts.partner;
  const ev = await db.event.findMany({ where, orderBy: { ts: "asc" } });
  const by = <K extends string>(key: (e: Event) => K | null) => {
    const m = new Map<string, Event[]>();
    for (const e of ev) {
      const k = key(e);
      if (k == null) continue;
      (m.get(k) || m.set(k, []).get(k)!).push(e);
    }
    return Object.fromEntries([...m.entries()].sort().map(([k, v]) => [k, kpis(v)]));
  };
  return {
    generated_at: new Date().toISOString(),
    filters: { since: opts.since?.toISOString() ?? null, until: opts.until?.toISOString() ?? null, partner: opts.partner ?? null },
    total: kpis(ev),
    by_partner: by((e) => e.partnerChannel),
    by_date: by((e) => e.ts.toISOString().slice(0, 10)),
    definitions: {
      consenting_msmes: "Distinct sessions with a consent_given event",
      profiles_completed: "Distinct sessions with a profile_completed event",
      compliance_checklists: "checklist_shown events with step_key=compliance",
      credit_readiness_packs: "pack_downloaded events",
      referrals: "case_created events",
      time_to_next_action_median_min: "Median minutes between consecutive progress events (profile_completed, step_completed) within a session",
      pct_taking_advised_step: "Sessions with ≥1 step_completed (other than profile) ÷ sessions with profile_completed",
      satisfaction: "satisfaction_rating events (1–5), sampled after key journeys",
    },
  };
}
