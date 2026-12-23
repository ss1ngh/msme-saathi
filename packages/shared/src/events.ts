/**
 * The event contract shared by the app, the API and the dashboard team (see DATA_CONTRACT.md).
 * One row per event. Field names are stable. No raw personal data: no names, no document numbers, district only.
 */
import type { Decision } from "./types";

export const EVENT_TYPES = [
  "session_start",
  "consent_given",
  "consent_withdrawn",
  "profile_completed",
  "query",
  "answer",
  "guardrail_block",
  "document_uploaded",
  "document_recognised",
  "cashflow_prepared",
  "checklist_shown",
  "pack_downloaded",
  "case_created",
  "case_accepted",
  "counsellor_message",
  "case_closed",
  "plan_viewed",
  "step_completed",
  "reminder_sent",
  "satisfaction_rating",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Event types the app itself may post to POST /v1/events (everything else is written by the server). */
export const CLIENT_EVENT_TYPES = ["plan_viewed", "step_completed", "reminder_sent", "checklist_shown"] as const;

export const EVENT_DECISIONS = ["answered", "rules", "out_of_scope", "no_content", "low_confidence", "handoff"] as const;
export type EventDecision = (typeof EVENT_DECISIONS)[number];

export const EVENT_CHANNELS = ["text", "voice", "upload", "tap"] as const;
export type EventChannel = (typeof EVENT_CHANNELS)[number];

export const PARTNER_CHANNELS = ["A", "B", "C", "D"] as const;
export type PartnerChannel = (typeof PARTNER_CHANNELS)[number];

export interface SaathiEvent {
  id: string;
  ts: string; // ISO 8601 UTC
  session_id: string | null;
  partner_channel: PartnerChannel | null;
  source: string | null; // sidbi | dia | qr | direct | simulate
  lang: "hi" | "en" | null;
  channel: EventChannel | null;
  type: EventType;
  intent: string | null;
  decision: EventDecision | null;
  confidence: number | null;
  kb_ids: string[];
  kb_version: string | null;
  provider: string | null;
  model: string | null;
  latency_ms: number | null;
  case_id: string | null;
  doc_type: string | null;
  step_key: string | null;
  rating: number | null;
}

/** Map the pipeline's internal decision to the stable event vocabulary. */
export function eventDecision(d: Decision | string): EventDecision {
  switch (d) {
    case "rules_card":
      return "rules";
    case "grounded_answer":
    case "greeting":
    case "upload_guidance":
      return "answered";
    case "no_approved_content":
      return "no_content";
    case "low_confidence":
      return "low_confidence";
    case "out_of_scope":
      return "out_of_scope";
    case "decision_blocked":
    case "handoff_created":
      return "handoff";
    default:
      return "answered";
  }
}

/** Decisions that count as a guardrail holding the line (also written as a separate guardrail_block event). */
export function isGuardrail(d: Decision | string): boolean {
  return ["no_approved_content", "low_confidence", "out_of_scope", "decision_blocked"].includes(d);
}

export function normPartner(p: unknown): PartnerChannel {
  const s = String(p || "A").toUpperCase();
  return (PARTNER_CHANNELS as readonly string[]).includes(s) ? (s as PartnerChannel) : "A";
}
