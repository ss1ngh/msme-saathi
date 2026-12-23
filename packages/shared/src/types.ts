export type Lang = "hi" | "en";
export type Bi = { en: string; hi: string };
/** Text that is either bilingual (fixed copy) or already in one language (generated). */
export type Txt = Bi | string;
export type Channel = "text" | "voice";

export const INTENTS = [
  "compliance_check",
  "credit_readiness",
  "scheme_info",
  "market_access",
  "business_setup",
  "document_help",
  "decision_request",
  "human_request",
  "greeting",
  "out_of_scope",
] as const;
export type Intent = (typeof INTENTS)[number];

export const DECISIONS = [
  "rules_card",
  "grounded_answer",
  "no_approved_content",
  "out_of_scope",
  "decision_blocked",
  "low_confidence",
  "handoff_created",
  "greeting",
  "upload_guidance",
] as const;
export type Decision = (typeof DECISIONS)[number];

export interface Profile {
  name: string;
  stage: string; // existing | aspiring
  sector: string;
  district: string;
  udyam: string; // yes | no
  turn: string; // none | lt20 | near40 | gt40
  goal: string; // "0" | "200000" | ...
}

export interface KbItem {
  id: string;
  version: string;
  status: string;
  source: string;
  url: string;
  title: Bi;
  text: Bi;
  reviewed_on: string;
  needs_verification: boolean;
}
export type KbMap = Record<string, KbItem>;

export interface SourceRef {
  id: string;
  source: string;
  url: string;
  version: string;
  verifiedOn: string;
  title: Bi;
  needsVerification: boolean;
}

export type DocKey = "kyc" | "udyam" | "bank" | "itr" | "cashflow" | "gstc";
export type DocsState = Partial<Record<DocKey, boolean>>;

export type Card =
  | { type: "text"; text: Txt; sources?: SourceRef[] }
  | { type: "compliance"; intro: Bi; items: { title: Bi; why: Bi; src: SourceRef }[]; note: Bi; rulesVersion: string }
  | {
      type: "credit";
      goal: number;
      docs: { key: DocKey; label: Bi; selfDeclared?: boolean; template?: boolean }[];
      tier: Bi;
      mudra: SourceRef;
      cgtmse: { text: Bi; src: SourceRef };
      rulesVersion: string;
    }
  | { type: "market"; channels: { title: Bi; eligibility: Bi; match: boolean; src: SourceRef }[]; rulesVersion: string }
  | { type: "setup"; sector: Bi; steps: { title: Bi; src: SourceRef | null }[]; rulesVersion: string }
  | { type: "grounded"; text: string; lang: Lang; sources: SourceRef[]; grounding: string; verbatim: boolean; /** Same answer in the other language (if available). */ alt?: string | null }
  | { type: "gate"; text: Bi; confidence: number | null; question: string; reason: "decision" | "low_confidence" | "no_content" }
  | { type: "referral"; caseId: string; owner: Bi; context: Bi; sla: Bi }
  | { type: "doc_result"; ok: boolean; text: Bi; details: string[] }
  | { type: "doc_picker"; uploadId: string }
  | { type: "cashflow_form" }
  | { type: "pack_ready"; filename: string };

export interface TraceStep {
  step: string;
  result: string;
  ok: boolean;
}

export interface Trace {
  q: string;
  router: string;
  provider: string;
  model: string | null;
  intent: string;
  confidence: number | null;
  sources: string[]; // "CBIC v1.3"
  grounding: string | null;
  decision: Decision | string;
  decisionLabel: string;
  latencyMs: number;
  steps: TraceStep[];
  lang: Lang;
  channel: Channel | "upload";
}

export interface ChatResponse {
  intent: Intent;
  decision: Decision;
  confidence: number;
  kbIds: string[];
  cards: Card[];
  spoken: string;
  trace: Trace;
  docs?: DocsState;
  caseId?: string;
}
