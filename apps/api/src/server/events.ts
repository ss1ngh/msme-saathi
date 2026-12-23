/**
 * Telemetry events (DATA_CONTRACT.md) and the audit log (D15). Events never carry personal data:
 * no names, no document numbers, district only.
 */
import { db } from "../db";
import { publish } from "./bus";
import type { Event as Row } from "@prisma/client";
import type { EventType, SaathiEvent } from "@saathi/shared";

export interface EventInput {
  type: EventType;
  sessionId?: string | null;
  partner?: string | null;
  source?: string | null;
  lang?: string | null;
  channel?: string | null;
  intent?: string | null;
  decision?: string | null;
  confidence?: number | null;
  kbIds?: string[] | null;
  kbVersion?: string | null;
  provider?: string | null;
  model?: string | null;
  latencyMs?: number | null;
  caseId?: string | null;
  docType?: string | null;
  stepKey?: string | null;
  rating?: number | null;
  district?: string | null;
  ts?: Date;
}

/** Session context (partner, source, district) is filled in automatically when sessionId is given. */
export async function logEvent(e: EventInput): Promise<SaathiEvent> {
  let { partner, source, district } = e;
  if (e.sessionId && (partner === undefined || source === undefined || district === undefined)) {
    const s = await db.session.findUnique({ where: { id: e.sessionId }, select: { partner: true, source: true, profile: { select: { district: true } } } });
    partner ??= s?.partner ?? null;
    source ??= s?.source ?? null;
    district ??= s?.profile?.district ? s.profile.district.split(",")[0].trim() : null;
  }
  const row = await db.event.create({
    data: {
      ts: e.ts,
      type: e.type,
      sessionId: e.sessionId ?? null,
      partnerChannel: partner ?? null,
      source: source ?? null,
      lang: e.lang ?? null,
      channel: e.channel ?? null,
      intent: e.intent ?? null,
      decision: e.decision ?? null,
      confidence: e.confidence == null ? null : Math.round(e.confidence * 100) / 100,
      kbIds: e.kbIds && e.kbIds.length ? e.kbIds.join(",") : null,
      kbVersion: e.kbVersion ?? null,
      provider: e.provider ?? null,
      model: e.model ?? null,
      latencyMs: e.latencyMs == null ? null : Math.round(e.latencyMs),
      caseId: e.caseId ?? null,
      docType: e.docType ?? null,
      stepKey: e.stepKey ?? null,
      rating: e.rating ?? null,
      district: district ?? null,
    },
  });
  const out = toContract(row);
  publish("events", { event: out });
  return out;
}

export function toContract(r: Row): SaathiEvent {
  return {
    id: r.id,
    ts: r.ts.toISOString(),
    session_id: r.sessionId,
    partner_channel: (r.partnerChannel as SaathiEvent["partner_channel"]) ?? null,
    source: r.source,
    lang: (r.lang as SaathiEvent["lang"]) ?? null,
    channel: (r.channel as SaathiEvent["channel"]) ?? null,
    type: r.type as SaathiEvent["type"],
    intent: r.intent,
    decision: (r.decision as SaathiEvent["decision"]) ?? null,
    confidence: r.confidence,
    kb_ids: r.kbIds ? r.kbIds.split(",") : [],
    kb_version: r.kbVersion,
    provider: r.provider,
    model: r.model,
    latency_ms: r.latencyMs,
    case_id: r.caseId,
    doc_type: r.docType,
    step_key: r.stepKey,
    rating: r.rating,
  };
}

export interface AuditInput {
  sessionId?: string | null;
  actor?: string;
  action: string;
  step?: string | null;
  result: string;
  ok?: boolean;
  kbVersion?: string | null;
  rules?: string | null;
  requestId?: string | null;
}

export async function audit(a: AuditInput | AuditInput[]) {
  const rows = Array.isArray(a) ? a : [a];
  if (!rows.length) return;
  await db.audit.createMany({
    data: rows.map((x) => ({ ...x, result: x.result.slice(0, 1000), actor: x.actor || "system", ok: x.ok ?? true })),
  });
}
