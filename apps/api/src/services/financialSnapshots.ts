/** Recompute and persist immutable RiskSnapshot rows. Dashboard reads only these snapshots. */
import type { RiskSnapshot } from "@prisma/client";
import { db } from "../db";
import { computeRisk, type RiskResult } from "./financialEngine";

export async function recomputeRiskSnapshot(sessionId: string): Promise<RiskResult | null> {
  const session = await db.session.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      documents: { select: { id: true, typ: true, status: true } },
      financialPeriods: true,
    },
  });
  if (!session) return null;

  const result = computeRisk({ periods: session.financialPeriods, documents: session.documents });

  await db.$transaction([
    db.riskSnapshot.updateMany({ where: { sessionId, isLatest: true }, data: { isLatest: false } }),
    db.riskSnapshot.create({
      data: {
        sessionId,
        band: result.band,
        score: result.score,
        topReason: result.topReason,
        coveragePct: result.coveragePct,
        documentCompletenessPct: result.documentCompletenessPct,
        verifiedBankMonths: result.verifiedBankMonths,
        needsReviewCount: result.needsReviewCount,
        reasonsJson: JSON.stringify(result.reasons),
        metricsJson: JSON.stringify(result.metrics),
        hardFlagsJson: JSON.stringify(result.hardFlags),
        configVersion: result.configVersion,
        formulaVersion: result.formulaVersion,
        isLatest: true,
      },
    }),
  ]);
  return result;
}

export interface ParsedSnapshot {
  id: string;
  session_id: string;
  band: string;
  score: number | null;
  top_reason: string | null;
  coverage_pct: number;
  document_completeness_pct: number;
  verified_bank_months: number;
  needs_review_count: number;
  reasons: unknown[];
  metrics: Record<string, unknown>;
  hard_flags: string[];
  config_version: string;
  formula_version: string;
  computed_at: string;
}

function safeJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function parseSnapshot(row: RiskSnapshot): ParsedSnapshot {
  return {
    id: row.id,
    session_id: row.sessionId,
    band: row.band,
    score: row.score,
    top_reason: row.topReason,
    coverage_pct: row.coveragePct,
    document_completeness_pct: row.documentCompletenessPct,
    verified_bank_months: row.verifiedBankMonths,
    needs_review_count: row.needsReviewCount,
    reasons: safeJson<unknown[]>(row.reasonsJson, []),
    metrics: safeJson<Record<string, unknown>>(row.metricsJson, {}),
    hard_flags: safeJson<string[]>(row.hardFlagsJson, []),
    config_version: row.configVersion,
    formula_version: row.formulaVersion,
    computed_at: row.computedAt.toISOString(),
  };
}
