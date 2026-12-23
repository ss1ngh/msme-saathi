/** Shared JSON schemas for OpenAPI. Kept loose where the payload is a rendered card (see packages/shared/src/types.ts). */
export const S = {
  lang: { type: "string", enum: ["hi", "en"] },
  partner: { type: "string", enum: ["A", "B", "C", "D"] },
  error: { type: "object", properties: { error: { type: "string" }, message: { type: "string" } } },
  profile: {
    type: "object",
    required: ["stage", "sector", "district", "udyam", "turn", "goal"],
    properties: {
      name: { type: "string", maxLength: 60 },
      stage: { type: "string", enum: ["existing", "aspiring"] },
      sector: { type: "string", enum: ["handloom", "food", "retail", "services", "mfg"] },
      district: { type: "string", maxLength: 80 },
      udyam: { type: "string", enum: ["yes", "no"] },
      turn: { type: "string", enum: ["none", "lt20", "near40", "gt40"] },
      goal: { type: "string", enum: ["0", "200000", "500000", "1000000"] },
    },
  },
  event: {
    type: "object",
    description: "One telemetry event. See DATA_CONTRACT.md.",
    properties: {
      id: { type: "string" },
      ts: { type: "string", format: "date-time" },
      session_id: { type: ["string", "null"] },
      partner_channel: { type: ["string", "null"] },
      source: { type: ["string", "null"] },
      lang: { type: ["string", "null"] },
      channel: { type: ["string", "null"] },
      type: { type: "string" },
      intent: { type: ["string", "null"] },
      decision: { type: ["string", "null"] },
      confidence: { type: ["number", "null"] },
      kb_ids: { type: "array", items: { type: "string" } },
      kb_version: { type: ["string", "null"] },
      provider: { type: ["string", "null"] },
      model: { type: ["string", "null"] },
      latency_ms: { type: ["integer", "null"] },
      case_id: { type: ["string", "null"] },
      doc_type: { type: ["string", "null"] },
      step_key: { type: ["string", "null"] },
      rating: { type: ["integer", "null"] },
    },
  },
} as const;

type Sec = Record<string, string[]>[];
export const sessionAuth: Sec = [{ sessionToken: [] }];
export const dashAuth: Sec = [{ apiKey: [] }, { dashboardJwt: [] }];
