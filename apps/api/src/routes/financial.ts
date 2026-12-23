/** Financial Advisory dashboard endpoints (/v1/financial/*). Dashboard role only. */
import type { FastifyInstance } from "fastify";
import { db } from "../db";
import { requireDashboard } from "../server/auth";
import { audit } from "../server/events";
import { dashAuth } from "./schemas";
import { FINANCIAL_CONFIG_VERSION, FINANCIAL_FORMULA_VERSION, REQUIRED_DOCUMENTS, RISK_BANDS, SCORE_WEIGHTS } from "../services/financialConfig";
import { computeRisk, parseRupeeToPaise, reconcileBankPeriod } from "../services/financialEngine";
import { parseSnapshot } from "../services/financialSnapshots";
import { recomputeRiskSnapshot } from "../services/financialSnapshots";

const STALE_AFTER_MS = 7 * 24 * 3600_000;

function staleOf(computedAt: Date, now = Date.now()): boolean {
  return now - computedAt.getTime() > STALE_AFTER_MS;
}

function paise(value: bigint | null | undefined): string | null {
  return value == null ? null : value.toString();
}

function hasRecognisedGst(documents: Array<{ typ: string; status: string }>): boolean {
  return documents.some(
    (d) => d.status === "recognised" && ["gstc", "gstr1", "gstr3b"].includes(d.typ),
  );
}

/** Existing snapshots computed before gstc was accepted are corrected on read without a DB write. */
function needsGstRefresh(snap: { reasonsJson?: string; reasons?: unknown[] }, hasGst: boolean): boolean {
  if (!hasGst) return false;
  const raw = snap.reasonsJson ?? JSON.stringify(snap.reasons ?? []);
  return raw.includes('"missing_gstreturns"');
}

function completenessCounts(metricsJson: string, pct: number): { count: number; total: number } {
  const total = REQUIRED_DOCUMENTS.length;
  try {
    const metrics = JSON.parse(metricsJson) as {
      documentChecklist?: Array<{ status?: string }>;
    };
    const checklist = metrics.documentChecklist;
    if (Array.isArray(checklist) && checklist.length > 0) {
      return {
        count: checklist.filter((d) => d.status === "present").length,
        total: checklist.length,
      };
    }
  } catch {
    // Fall back to the stored percentage below.
  }
  return { count: Math.round((pct / 100) * total), total };
}

type PeriodRow = {
  id: string;
  sessionId: string;
  documentId: string | null;
  kind: string;
  periodStart: Date;
  periodEnd: Date;
  status: string;
  openingPaise: bigint | null;
  closingPaise: bigint | null;
  totalCreditsPaise: bigint | null;
  totalDebitsPaise: bigint | null;
  ownAccountCreditsPaise: bigint | null;
  loanDisbursalPaise: bigint | null;
  reversalsRefundsPaise: bigint | null;
  emiPaise: bigint | null;
  emiConfirmed: boolean | null;
  inwardBounces: number | null;
  presentedDebits: number | null;
  gstTaxablePaise: bigint | null;
  gstZeroRatedPaise: bigint | null;
  gstExemptPaise: bigint | null;
  gstOutwardTotalPaise: bigint | null;
  gstFilingDueDate: Date | null;
  gstFiledAt: Date | null;
  patPaise: bigint | null;
  depreciationPaise: bigint | null;
  interestPaise: bigint | null;
  principalDuePaise: bigint | null;
  totalBorrowingsPaise: bigint | null;
  currentAssetsPaise: bigint | null;
  currentLiabilitiesPaise: bigint | null;
  equityPaise: bigint | null;
  receivablesPaise: bigint | null;
  creditSalesPaise: bigint | null;
  reconciliationDiffPaise: bigint | null;
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  confidence: number | null;
  extractionMethod: string | null;
  formulaVersion: string;
  computedAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

function serializePeriod(p: PeriodRow) {
  return {
    id: p.id,
    session_id: p.sessionId,
    document_id: p.documentId,
    kind: p.kind,
    period_start: p.periodStart.toISOString(),
    period_end: p.periodEnd.toISOString(),
    status: p.status,
    opening_paise: paise(p.openingPaise),
    closing_paise: paise(p.closingPaise),
    total_credits_paise: paise(p.totalCreditsPaise),
    total_debits_paise: paise(p.totalDebitsPaise),
    own_account_credits_paise: paise(p.ownAccountCreditsPaise),
    loan_disbursals_paise: paise(p.loanDisbursalPaise),
    reversals_refunds_paise: paise(p.reversalsRefundsPaise),
    emi_paise: paise(p.emiPaise),
    emi_confirmed: p.emiConfirmed,
    inward_bounces: p.inwardBounces,
    presented_debits: p.presentedDebits,
    gst_taxable_paise: paise(p.gstTaxablePaise),
    gst_zero_rated_paise: paise(p.gstZeroRatedPaise),
    gst_exempt_paise: paise(p.gstExemptPaise),
    gst_outward_total_paise: paise(p.gstOutwardTotalPaise),
    gst_filing_due_date: p.gstFilingDueDate?.toISOString() ?? null,
    gst_filed_at: p.gstFiledAt?.toISOString() ?? null,
    pat_paise: paise(p.patPaise),
    depreciation_paise: paise(p.depreciationPaise),
    interest_paise: paise(p.interestPaise),
    principal_due_paise: paise(p.principalDuePaise),
    total_borrowings_paise: paise(p.totalBorrowingsPaise),
    current_assets_paise: paise(p.currentAssetsPaise),
    current_liabilities_paise: paise(p.currentLiabilitiesPaise),
    equity_paise: paise(p.equityPaise),
    receivables_paise: paise(p.receivablesPaise),
    credit_sales_paise: paise(p.creditSalesPaise),
    reconciliation_diff_paise: paise(p.reconciliationDiffPaise),
    review_note: p.reviewNote,
    reviewed_by: p.reviewedBy,
    reviewed_at: p.reviewedAt?.toISOString() ?? null,
    confidence: p.confidence,
    extraction_method: p.extractionMethod,
    formula_version: p.formulaVersion,
    computed_at: p.computedAt.toISOString(),
    created_at: p.createdAt.toISOString(),
    updated_at: p.updatedAt.toISOString(),
  };
}

const MONEY_REVIEW_FIELDS = {
  opening: "openingPaise",
  closing: "closingPaise",
  total_credits: "totalCreditsPaise",
  total_debits: "totalDebitsPaise",
  own_account_credits: "ownAccountCreditsPaise",
  loan_disbursals: "loanDisbursalPaise",
  reversals_refunds: "reversalsRefundsPaise",
  emi: "emiPaise",
  gst_taxable: "gstTaxablePaise",
  gst_zero_rated: "gstZeroRatedPaise",
  gst_exempt: "gstExemptPaise",
  gst_outward_total: "gstOutwardTotalPaise",
  pat: "patPaise",
  depreciation: "depreciationPaise",
  interest: "interestPaise",
  principal_due: "principalDuePaise",
  total_borrowings: "totalBorrowingsPaise",
  current_assets: "currentAssetsPaise",
  current_liabilities: "currentLiabilitiesPaise",
  equity: "equityPaise",
  receivables: "receivablesPaise",
  credit_sales: "creditSalesPaise",
} as const;

const INT_REVIEW_FIELDS = {
  inward_bounces: "inwardBounces",
  presented_debits: "presentedDebits",
} as const;

export default async function financialRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireDashboard };

  app.get(
    "/financial/risks",
    {
      ...auth,
      schema: {
        tags: ["dashboard"],
        summary: "Financial Advisory: portfolio band summary + paginated MSME risk queue (latest snapshots only)",
        security: dashAuth,
        querystring: {
          type: "object",
          properties: {
            q: { type: "string", maxLength: 120 },
            band: { type: "string", enum: [...RISK_BANDS] },
            sector: { type: "string", maxLength: 40 },
            page: { type: "integer", minimum: 1 },
            page_size: { type: "integer", minimum: 1, maximum: 100 },
          },
        },
      },
    },
    async (req) => {
      const q = req.query as Record<string, string>;
      const page = Math.max(1, Number(q.page) || 1);
      const pageSize = Math.min(100, Math.max(1, Number(q.page_size) || 20));
      const search = (q.q || "").trim().slice(0, 120);

      const where = {
        profile: { isNot: null },
        ...(q.sector ? { profile: { is: { sector: q.sector }, isNot: null } } : {}),
        ...(search
          ? {
              OR: [
                { id: { contains: search, mode: "insensitive" as const } },
                { profile: { is: { name: { contains: search, mode: "insensitive" as const } } } },
                { profile: { is: { district: { contains: search, mode: "insensitive" as const } } } },
              ],
            }
          : {}),
        ...(q.band ? { riskSnapshots: { some: { isLatest: true, band: q.band } } } : {}),
      };

      const [total, rows, snapshots] = await Promise.all([
        db.session.count({ where }),
        db.session.findMany({
          where,
          orderBy: { lastSeenAt: "desc" },
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            profile: { select: { name: true, stage: true, sector: true, district: true, udyam: true, turn: true, goal: true } },
            riskSnapshots: { where: { isLatest: true }, orderBy: { computedAt: "desc" }, take: 1 },
            financialPeriods: true,
            documents: { select: { id: true, typ: true, status: true } },
          },
        }),
        db.riskSnapshot.findMany({ where: { isLatest: true }, select: { sessionId: true, band: true, computedAt: true } }),
      ]);

      const now = Date.now();
      const bandCounts: Record<string, number> = Object.fromEntries(RISK_BANDS.map((b) => [b, 0]));
      for (const s of snapshots) bandCounts[s.band] = (bandCounts[s.band] ?? 0) + 1;
      const needsReviewDocs = await db.documentExtraction.count({ where: { status: "needs_review" } });
      const sectorRows = await db.profile.findMany({ select: { sector: true }, distinct: ["sector"], orderBy: { sector: "asc" } });

      return {
        generated_at: new Date().toISOString(),
        summary: {
          bands: bandCounts,
          total_sessions: snapshots.length,
          needs_review_documents: needsReviewDocs,
        },
        filters: { sectors: sectorRows.map((s) => s.sector).filter(Boolean) },
        items: rows.map((s) => {
          const snap = s.riskSnapshots[0];
          const refreshed =
            snap && needsGstRefresh(snap, hasRecognisedGst(s.documents))
              ? computeRisk({ periods: s.financialPeriods, documents: s.documents })
              : null;
          const band = refreshed?.band ?? snap?.band ?? "Insufficient data";
          const score = refreshed ? refreshed.score : (snap?.score ?? null);
          const topReason =
            refreshed?.topReason ?? snap?.topReason ?? "No risk snapshot computed yet.";
          const coveragePct = refreshed?.coveragePct ?? snap?.coveragePct ?? 0;
          const completenessPct =
            refreshed?.documentCompletenessPct ?? snap?.documentCompletenessPct ?? 0;
          const verifiedBankMonths =
            refreshed?.verifiedBankMonths ?? snap?.verifiedBankMonths ?? 0;
          const needsReviewCount =
            refreshed?.needsReviewCount ?? snap?.needsReviewCount ?? 0;
          const hardFlags = refreshed
            ? refreshed.hardFlags
            : snap
              ? (JSON.parse(snap.hardFlagsJson) as string[])
              : [];
          const counts = refreshed
            ? completenessCounts(JSON.stringify(refreshed.metrics), completenessPct)
            : snap
              ? completenessCounts(snap.metricsJson, completenessPct)
              : { count: 0, total: REQUIRED_DOCUMENTS.length };
          return {
            session_id: s.id,
            name: s.profile?.name || "Unnamed MSME",
            sector: s.profile?.sector ?? null,
            district: s.profile?.district?.split(",")[0]?.trim() ?? null,
            stage: s.profile?.stage ?? null,
            udyam_declared: s.profile?.udyam ?? null,
            loan_goal_self_declared: s.profile?.goal ?? null,
            band,
            score,
            top_reason: topReason,
            coverage_pct: coveragePct,
            document_completeness_pct: completenessPct,
            document_completeness_count: counts.count,
            document_completeness_total: counts.total,
            verified_bank_months: verifiedBankMonths,
            needs_review_count: needsReviewCount,
            snapshot_computed_at: snap?.computedAt.toISOString() ?? null,
            stale: snap ? staleOf(snap.computedAt, now) : false,
            hard_flags: hardFlags,
          };
        }),
        total,
        page,
        page_size: pageSize,
        total_pages: Math.ceil(total / pageSize),
      };
    },
  );

  app.get(
    "/financial/risks/:sessionId",
    {
      ...auth,
      schema: {
        tags: ["dashboard"],
        summary: "Financial Advisory: one MSME's latest risk snapshot, periods, extraction state and document checklist",
        security: dashAuth,
        querystring: { type: "object", properties: { open: { type: "string" } } },
      },
    },
    async (req, reply) => {
      const { sessionId } = req.params as { sessionId: string };
      const session = await db.session.findUnique({
        where: { id: sessionId },
        select: {
          id: true,
          profile: { select: { name: true, stage: true, sector: true, district: true, udyam: true, turn: true, goal: true } },
          riskSnapshots: { where: { isLatest: true }, orderBy: { computedAt: "desc" }, take: 1 },
          financialPeriods: { orderBy: [{ kind: "asc" }, { periodStart: "asc" }] },
          documents: { orderBy: { createdAt: "desc" }, select: { id: true, typ: true, status: true, method: true, confidence: true, createdAt: true } },
          documentExtractions: { orderBy: { createdAt: "desc" }, select: { documentId: true, status: true, failureReason: true, duplicateOfId: true, confidence: true, extractionMethod: true, periodStart: true, periodEnd: true, statementMonthCount: true, reconciliationDiffPaise: true, createdAt: true } },
        },
      });
      if (!session) return reply.code(404).send({ error: "not_found" });
      const snap = session.riskSnapshots[0] ?? null;
      const parsedSnap = snap ? parseSnapshot(snap) : null;
      const refreshed =
        snap && parsedSnap && needsGstRefresh(parsedSnap, hasRecognisedGst(session.documents))
          ? computeRisk({ periods: session.financialPeriods, documents: session.documents })
          : null;
      const snapshot = parsedSnap
        ? {
            ...parsedSnap,
            ...(refreshed
              ? {
                  band: refreshed.band,
                  score: refreshed.score,
                  top_reason: refreshed.topReason,
                  coverage_pct: refreshed.coveragePct,
                  document_completeness_pct: refreshed.documentCompletenessPct,
                  verified_bank_months: refreshed.verifiedBankMonths,
                  needs_review_count: refreshed.needsReviewCount,
                  reasons: refreshed.reasons,
                  metrics: refreshed.metrics,
                  hard_flags: refreshed.hardFlags,
                }
              : {}),
            stale: staleOf(snap.computedAt),
          }
        : null;
      if ((req.query as Record<string, string>).open === "1") {
        await audit({ actor: req.actor, action: "dashboard", step: "view_financial_risk", result: sessionId, sessionId });
      }
      return {
        session_id: session.id,
        profile: session.profile
          ? { ...session.profile, loan_goal_self_declared: session.profile.goal }
          : null,
        snapshot,
        periods: session.financialPeriods.map((p) => serializePeriod(p as PeriodRow)),
        documents: session.documents.map((d) => ({
          id: d.id,
          type: d.typ,
          status: d.status,
          method: d.method,
          confidence: d.confidence,
          created_at: d.createdAt.toISOString(),
        })),
        extractions: session.documentExtractions.map((e) => ({
          document_id: e.documentId,
          status: e.status,
          failure_reason: e.failureReason,
          duplicate_of_id: e.duplicateOfId,
          confidence: e.confidence,
          extraction_method: e.extractionMethod,
          period_start: e.periodStart?.toISOString() ?? null,
          period_end: e.periodEnd?.toISOString() ?? null,
          month_count: e.statementMonthCount,
          reconciliation_diff_paise: paise(e.reconciliationDiffPaise),
          created_at: e.createdAt.toISOString(),
        })),
        engine: {
          config_version: FINANCIAL_CONFIG_VERSION,
          formula_version: FINANCIAL_FORMULA_VERSION,
          score_weights: SCORE_WEIGHTS,
        },
      };
    },
  );

  app.patch(
    "/financial/periods/:periodId/review",
    {
      ...auth,
      schema: {
        tags: ["dashboard"],
        summary: "Counsellor review: correct a period's figures, re-run BigInt reconciliation and recompute the risk snapshot",
        security: dashAuth,
        body: {
          type: "object",
          required: ["review_note"],
          additionalProperties: false,
          properties: {
            review_note: { type: "string", minLength: 1, maxLength: 500 },
            counsellor: { type: "string", maxLength: 80 },
            opening: { type: ["string", "null"] },
            closing: { type: ["string", "null"] },
            total_credits: { type: ["string", "null"] },
            total_debits: { type: ["string", "null"] },
            own_account_credits: { type: ["string", "null"] },
            loan_disbursals: { type: ["string", "null"] },
            reversals_refunds: { type: ["string", "null"] },
            emi: { type: ["string", "null"] },
            emi_confirmed: { type: "boolean" },
            inward_bounces: { type: ["integer", "null"], minimum: 0 },
            presented_debits: { type: ["integer", "null"], minimum: 0 },
            gst_taxable: { type: ["string", "null"] },
            gst_zero_rated: { type: ["string", "null"] },
            gst_exempt: { type: ["string", "null"] },
            gst_outward_total: { type: ["string", "null"] },
            pat: { type: ["string", "null"] },
            depreciation: { type: ["string", "null"] },
            interest: { type: ["string", "null"] },
            principal_due: { type: ["string", "null"] },
            total_borrowings: { type: ["string", "null"] },
            current_assets: { type: ["string", "null"] },
            current_liabilities: { type: ["string", "null"] },
            equity: { type: ["string", "null"] },
            receivables: { type: ["string", "null"] },
            credit_sales: { type: ["string", "null"] },
          },
        },
      },
    },
    async (req, reply) => {
      const { periodId } = req.params as { periodId: string };
      const b = req.body as Record<string, unknown>;
      const reviewNote = String(b.review_note ?? "").trim();
      if (!reviewNote) return reply.code(400).send({ error: "review_note_required", message: "A review note is required." });
      const period = await db.financialPeriod.findUnique({ where: { id: periodId } });
      if (!period) return reply.code(404).send({ error: "not_found" });
      if (period.kind !== "bank") {
        return reply.code(400).send({ error: "unsupported_kind", message: "Only bank periods can be reviewed here." });
      }

      const data: Record<string, unknown> = {};
      for (const [key, column] of Object.entries(MONEY_REVIEW_FIELDS)) {
        if (!(key in b)) continue;
        const raw = b[key];
        if (raw === null || raw === "") {
          data[column] = null;
          continue;
        }
        const parsed = parseRupeeToPaise(raw);
        if (parsed === null) {
          return reply.code(400).send({ error: "invalid_amount", message: `${key} must be an exact rupee amount like "1,25,000.50".` });
        }
        data[column] = parsed;
      }
      for (const [key, column] of Object.entries(INT_REVIEW_FIELDS)) {
        if (!(key in b)) continue;
        const raw = b[key];
        if (raw === null) {
          data[column] = null;
          continue;
        }
        if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) {
          return reply.code(400).send({ error: "invalid_count", message: `${key} must be a non-negative integer.` });
        }
        data[column] = raw;
      }
      if (typeof b.emi_confirmed === "boolean") data.emiConfirmed = b.emi_confirmed;

      const merged = {
        openingPaise: "openingPaise" in data ? (data.openingPaise as bigint | null) : period.openingPaise,
        totalCreditsPaise: "totalCreditsPaise" in data ? (data.totalCreditsPaise as bigint | null) : period.totalCreditsPaise,
        totalDebitsPaise: "totalDebitsPaise" in data ? (data.totalDebitsPaise as bigint | null) : period.totalDebitsPaise,
        closingPaise: "closingPaise" in data ? (data.closingPaise as bigint | null) : period.closingPaise,
      };
      const recon = reconcileBankPeriod(merged);
      data.reconciliationDiffPaise = recon.diffPaise;
      data.status = recon.status;
      data.reviewNote = reviewNote;
      data.reviewedBy = String(b.counsellor ?? "").trim().slice(0, 80) || req.actor || "dashboard";
      data.reviewedAt = new Date();
      data.computedAt = new Date();

      const updated = await db.financialPeriod.update({ where: { id: periodId }, data });
      if (period.documentId) {
        const siblings = await db.financialPeriod.findMany({ where: { documentId: period.documentId }, select: { status: true } });
        const allVerified = siblings.length > 0 && siblings.every((p) => p.status === "verified");
        await db.documentExtraction.updateMany({
          where: { documentId: period.documentId },
          data: allVerified ? { status: "verified", failureReason: null } : { status: "needs_review" },
        });
      }
      await recomputeRiskSnapshot(period.sessionId);
      await audit({
        sessionId: period.sessionId,
        actor: req.actor,
        action: "financial",
        step: "review_period",
        result: `period ${periodId}: status=${recon.status}${recon.reason !== "ok" ? ` reason=${recon.reason}` : ""}`,
        ok: recon.status === "verified",
      });
      return { ok: true, period: serializePeriod(updated as PeriodRow), session_id: period.sessionId };
    },
  );

  app.get(
    "/financial/advisory",
    {
      ...auth,
      schema: {
        tags: ["dashboard"],
        summary: "Financial Advisory: reviewed counsellor playbook, sector filters and suppressed-below-30 programme stats",
        security: dashAuth,
      },
    },
    async () => {
      const items = await db.advisoryContent.findMany({ where: { active: true }, orderBy: [{ sortOrder: "asc" }, { slug: "asc" }] });
      const sectorRows = await db.profile.findMany({ select: { sector: true }, distinct: ["sector"], orderBy: { sector: "asc" } });
      const n = await db.profile.count();
      let programmeStats: Record<string, unknown>;
      if (n >= 30) {
        const bySector = await db.profile.groupBy({ by: ["sector"], _count: { _all: true } });
        programmeStats = {
          n,
          suppressed: false,
          by_sector: Object.fromEntries(bySector.map((r) => [r.sector, r._count._all])),
        };
      } else {
        programmeStats = {
          n,
          suppressed: true,
          minimum_n: 30,
          note: `Portfolio benchmarks are hidden because n = ${n} (< 30).`,
        };
      }
      return {
        generated_at: new Date().toISOString(),
        sectors: sectorRows.map((s) => s.sector).filter(Boolean),
        items: items.map((i) => ({
          id: i.id,
          slug: i.slug,
          sector: i.sector,
          category: i.category,
          title: i.title,
          body: i.body,
          source_url: i.sourceUrl,
          last_verified: i.lastVerified.toISOString(),
          version: i.version,
          reviewed_by: i.reviewedBy,
        })),
        programme_stats: programmeStats,
      };
    },
  );
}
