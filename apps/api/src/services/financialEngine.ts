/**
 * Deterministic MSME credit-readiness engine. No LLM calls, no floats for money.
 * All money is integer paise (BigInt); ratios use scaled BigInt. Missing stays null.
 */
import {
  BPS,
  BOUNCE_LIMITS,
  EMI_BURDEN_BPS,
  FINANCIAL_CONFIG_VERSION,
  FINANCIAL_FORMULA_VERSION,
  MIN_VERIFIED_BANK_MONTHS,
  NEGATIVE_MONTH_LIMITS,
  REQUIRED_DOCUMENTS,
  SCORE_WEIGHTS,
  TREND_DROP_BPS,
  type RiskBand,
} from "./financialConfig";

/* ---------------- money parsing / formatting ---------------- */

/**
 * Parse an exact rupee string to integer paise without floats.
 * Accepts Indian/Western commas, optional currency marks, leading minus, and accounting parentheses.
 * Returns null for null/blank/unparseable input; "0" is 0n, not null.
 */
export function parseRupeeToPaise(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return parseRupeeToPaise(String(value));
  }
  if (typeof value !== "string") return null;
  let s = value.trim().replace(/[\u00a0\u2009\u202f]/g, " ");
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/^(?:₹|rs\.?|inr)\s*/i, "").trim();
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) {
    s = s.slice(1).trim();
  }
  s = s.replace(/[,\s]/g, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole, fraction = ""] = s.split(".");
  const paise = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  return negative && paise !== 0n ? -paise : paise;
}

/** Format integer paise as an Indian-grouped rupee string, e.g. 12500050n -> "1,25,000.50". */
export function formatPaise(paise: bigint): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const whole = (abs / 100n).toString();
  const frac = (abs % 100n).toString().padStart(2, "0");
  let grouped = whole;
  if (whole.length > 3) {
    const last3 = whole.slice(-3);
    const rest = whole.slice(0, -3);
    grouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3;
  }
  return `${negative ? "-" : ""}${grouped}.${frac}`;
}

export function paiseToJson(paise: bigint | null | undefined): string | null {
  return paise == null ? null : paise.toString();
}

/* ---------------- period helpers (calendar months, stored as UTC midnight of the IST date) ---------------- */

export function istMonthRange(year: number, monthIndex0: number): { periodStart: Date; periodEnd: Date; key: string } {
  const start = new Date(Date.UTC(year, monthIndex0, 1));
  const end = new Date(Date.UTC(year, monthIndex0 + 1, 0));
  return { periodStart: start, periodEnd: end, key: monthKey(start) };
}

export function monthKey(value: Date | string): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function toDate(value: Date | string): Date {
  return typeof value === "string" ? new Date(value) : value;
}

/** April–March financial year containing `date`, in IST/calendar date terms. */
export function financialYearOf(date: Date | string): { label: string; start: Date; end: Date } {
  const d = toDate(date);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const startYear = month >= 3 ? year : year - 1;
  return {
    label: `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`,
    start: new Date(Date.UTC(startYear, 3, 1)),
    end: new Date(Date.UTC(startYear + 1, 2, 31)),
  };
}

/* ---------------- reconciliation ---------------- */

export interface BankReconciliationInput {
  openingPaise: bigint | null;
  totalCreditsPaise: bigint | null;
  totalDebitsPaise: bigint | null;
  closingPaise: bigint | null;
}

export interface BankReconciliationResult {
  status: "verified" | "needs_review";
  diffPaise: bigint | null;
  reason: "ok" | "missing_fields" | "reconciliation_failed";
}

/** opening + total credits - total debits must equal closing exactly. Missing inputs never become zero. */
export function reconcileBankPeriod(input: BankReconciliationInput): BankReconciliationResult {
  const { openingPaise, totalCreditsPaise, totalDebitsPaise, closingPaise } = input;
  if (openingPaise == null || totalCreditsPaise == null || totalDebitsPaise == null || closingPaise == null) {
    return { status: "needs_review", diffPaise: null, reason: "missing_fields" };
  }
  const diff = openingPaise + totalCreditsPaise - totalDebitsPaise - closingPaise;
  return diff === 0n
    ? { status: "verified", diffPaise: 0n, reason: "ok" }
    : { status: "needs_review", diffPaise: diff, reason: "reconciliation_failed" };
}

/* ---------------- engine types ---------------- */

export interface EnginePeriod {
  id?: string;
  documentId: string | null;
  kind: string;
  periodStart: Date | string;
  periodEnd: Date | string;
  status: string;
  openingPaise?: bigint | null;
  closingPaise?: bigint | null;
  totalCreditsPaise?: bigint | null;
  totalDebitsPaise?: bigint | null;
  ownAccountCreditsPaise?: bigint | null;
  loanDisbursalPaise?: bigint | null;
  reversalsRefundsPaise?: bigint | null;
  emiPaise?: bigint | null;
  emiConfirmed?: boolean | null;
  inwardBounces?: number | null;
  presentedDebits?: number | null;
}

export interface EngineDocument {
  id: string;
  typ: string;
  status: string;
}

export type Severity = "high" | "medium" | "info";

export interface RiskReason {
  code: string;
  severity: Severity;
  title: string;
  detail: string;
  observed: string | null;
  threshold: string | null;
  period: string | null;
  sourceDocumentId: string | null;
  nextAction: string | null;
}

export interface MonthlyPoint {
  month: string;
  periodStart: string;
  periodEnd: string;
  sourceDocumentId: string | null;
  creditsPaise: string | null;
  debitsPaise: string | null;
  operatingCreditsPaise: string | null;
  totalDebitsPaise: string | null;
  emiPaise: string | null;
  inwardBounces: number | null;
}

export interface RiskResult {
  band: RiskBand;
  score: number | null;
  topReason: string | null;
  coveragePct: number;
  documentCompletenessPct: number;
  verifiedBankMonths: number;
  needsReviewCount: number;
  reasons: RiskReason[];
  hardFlags: string[];
  metrics: {
    generatedAt: string;
    monthly: MonthlyPoint[];
    totals: {
      totalOperatingCreditsPaise: string | null;
      totalEmiPaise: string | null;
      emiBurdenBps: string | null;
      operatingCreditTrendDropBps: string | null;
      inwardBounces6m: number | null;
      negativeCashFlowMonths: number | null;
    };
    scoreComponents: Record<string, number | null>;
    documentChecklist: Array<{ key: string; label: string; status: "present" | "missing" }>;
    hasEmiConfirmationPending: boolean;
  };
  configVersion: string;
  formulaVersion: string;
}

interface MonthFact {
  key: string;
  periodStart: Date;
  periodEnd: Date;
  sourceDocumentId: string | null;
  credits: bigint | null;
  debits: bigint | null;
  operatingCredits: bigint | null;
  emi: bigint | null;
  emiConfirmed: boolean | null;
  bounces: number | null;
}

function addMonths(key: string, delta: number): string {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return monthKey(d);
}

function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

function isFullMonth(start: Date, end: Date): boolean {
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return false;
  if (start.getUTCDate() !== 1) return false;
  const expectedEnd = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  return end.getUTCFullYear() === expectedEnd.getUTCFullYear() && end.getUTCMonth() === expectedEnd.getUTCMonth() && end.getUTCDate() === expectedEnd.getUTCDate();
}

function operatingCreditsOf(p: EnginePeriod): bigint | null {
  const { totalCreditsPaise, ownAccountCreditsPaise, loanDisbursalPaise, reversalsRefundsPaise } = p;
  if (totalCreditsPaise == null || ownAccountCreditsPaise == null || loanDisbursalPaise == null || reversalsRefundsPaise == null) return null;
  return totalCreditsPaise - ownAccountCreditsPaise - loanDisbursalPaise - reversalsRefundsPaise;
}

function reason(partial: Omit<RiskReason, "observed" | "threshold" | "period" | "sourceDocumentId" | "nextAction"> & Partial<RiskReason>): RiskReason {
  return {
    observed: null,
    threshold: null,
    period: null,
    sourceDocumentId: null,
    nextAction: null,
    ...partial,
  };
}

/** Main entry point. Pass all periods for the session; only verified bank months feed the rules. */
export function computeRisk(input: {
  periods: EnginePeriod[];
  documents: EngineDocument[];
  now?: Date;
}): RiskResult {
  const now = input.now ?? new Date();
  const reasons: RiskReason[] = [];

  // Only verified bank months are eligible; needs_review rows are counted and excluded.
  const needsReviewCount = input.periods.filter((p) => p.status !== "verified").length;
  const verifiedBank = input.periods
    .filter((p) => p.kind === "bank" && p.status === "verified")
    .map((p) => ({ p, start: toDate(p.periodStart), end: toDate(p.periodEnd) }))
    .filter(({ start, end }) => isFullMonth(start, end))
    .sort((a, b) => a.start.getTime() - b.start.getTime());

  const byMonth = new Map<string, EnginePeriod>();
  for (const { p, start } of verifiedBank) {
    const key = monthKey(start);
    if (byMonth.has(key)) {
      reasons.push(
        reason({
          code: "overlapping_bank_month",
          severity: "medium",
          title: "Overlapping bank statements",
          detail: `More than one verified bank statement covers ${monthLabel(key)}. Overlap must be resolved by a counsellor.`,
          period: monthLabel(key),
          sourceDocumentId: p.documentId,
          nextAction: "Check duplicate/overlapping statements and mark the incorrect period needs review.",
        }),
      );
      continue;
    }
    byMonth.set(key, p);
  }

  const sortedKeys = [...byMonth.keys()].sort();
  // Latest contiguous run of verified months.
  let runStart = sortedKeys.length - 1;
  while (runStart > 0 && addMonths(sortedKeys[runStart - 1], 1) === sortedKeys[runStart]) runStart--;
  const latestRun = runStart >= 0 ? sortedKeys.slice(runStart) : [];
  const verifiedBankMonths = sortedKeys.length;
  const coveragePct = Math.min(100, Math.floor((verifiedBankMonths / MIN_VERIFIED_BANK_MONTHS) * 100));

  const facts: MonthFact[] = latestRun.map((key) => {
    const p = byMonth.get(key)!;
    return {
      key,
      periodStart: toDate(p.periodStart),
      periodEnd: toDate(p.periodEnd),
      sourceDocumentId: p.documentId,
      credits: p.totalCreditsPaise ?? null,
      debits: p.totalDebitsPaise ?? null,
      operatingCredits: operatingCreditsOf(p),
      emi: p.emiPaise ?? null,
      emiConfirmed: p.emiConfirmed ?? null,
      bounces: p.inwardBounces ?? null,
    };
  });

  // Document checklist: recognised docs only, template placeholders excluded.
  const recognised = input.documents.filter((d) => d.status === "recognised");
  const hasType = (...types: string[]) => recognised.some((d) => types.includes(d.typ));
  const docStatus: Record<string, boolean> = {
    kyc: hasType("kyc"),
    udyam: hasType("udyam"),
    bank: hasType("bank"),
    itr: hasType("itr"),
    gstreturns: hasType("gstr1", "gstr3b", "gstc"),
  };
  const documentChecklist = REQUIRED_DOCUMENTS.map((d) => ({
    key: d.key,
    label: d.label,
    status: docStatus[d.key] ? ("present" as const) : ("missing" as const),
  }));
  const presentDocs = documentChecklist.filter((d) => d.status === "present").length;
  const documentCompletenessPct = Math.floor((presentDocs / REQUIRED_DOCUMENTS.length) * 100);

  for (const doc of REQUIRED_DOCUMENTS) {
    if (!docStatus[doc.key]) {
      reasons.push(
        reason({
          code: `missing_${doc.key}`,
          severity: "medium",
          title: `Missing ${doc.label}`,
          detail: `No recognised ${doc.label} document is on file. Template placeholders are not counted.`,
          nextAction: `Collect a clear ${doc.label} from the MSME before lender review.`,
        }),
      );
    }
  }

  if (verifiedBankMonths < MIN_VERIFIED_BANK_MONTHS || facts.length < MIN_VERIFIED_BANK_MONTHS) {
    reasons.unshift(
      reason({
        code: "insufficient_bank_months",
        severity: "info",
        title: "Insufficient verified bank history",
        detail: `Need at least ${MIN_VERIFIED_BANK_MONTHS} consecutive verified bank statement months to score. Found ${verifiedBankMonths} verified month(s)${verifiedBankMonths >= MIN_VERIFIED_BANK_MONTHS ? " with gaps in the latest run" : ""}.`,
        observed: `${verifiedBankMonths} verified month(s)`,
        threshold: `>= ${MIN_VERIFIED_BANK_MONTHS} consecutive verified months`,
        period: facts.length ? `${monthLabel(facts[0].key)}–${monthLabel(facts[facts.length - 1].key)}` : null,
        sourceDocumentId: facts.find((f) => f.sourceDocumentId)?.sourceDocumentId ?? null,
        nextAction: "Upload/review bank statements covering 6–12 continuous months.",
      }),
    );
    const monthly = facts.map(toMonthlyPoint);
    const insufficientReasons = reasons.filter((r) => r.code === "insufficient_bank_months" || r.code.startsWith("missing_") || r.code === "overlapping_bank_month");
    return {
      band: "Insufficient data",
      score: null,
      topReason: insufficientReasons[0]?.detail ?? "Insufficient verified bank history.",
      coveragePct,
      documentCompletenessPct,
      verifiedBankMonths,
      needsReviewCount,
      reasons,
      hardFlags: [],
      metrics: {
        generatedAt: now.toISOString(),
        monthly,
        totals: {
          totalOperatingCreditsPaise: null,
          totalEmiPaise: null,
          emiBurdenBps: null,
          operatingCreditTrendDropBps: null,
          inwardBounces6m: null,
          negativeCashFlowMonths: null,
        },
        scoreComponents: {},
        documentChecklist,
        hasEmiConfirmationPending: false,
      },
      configVersion: FINANCIAL_CONFIG_VERSION,
      formulaVersion: FINANCIAL_FORMULA_VERSION,
    };
  }

  // Six-month window: the latest 6 consecutive verified months.
  const window = facts.slice(-MIN_VERIFIED_BANK_MONTHS);
  const windowPeriod = `${monthLabel(window[0].key)}–${monthLabel(window[window.length - 1].key)}`;
  const sourceIds = [...new Set(window.map((f) => f.sourceDocumentId).filter((x): x is string => Boolean(x)))];
  const groupSource = sourceIds.length === 1 ? sourceIds[0] : null;

  /* ---- inward bounces (6m total) ---- */
  let bounceSeverity: Severity | null = null;
  let bounces6m: number | null = null;
  if (window.every((f) => f.bounces != null)) {
    bounces6m = window.reduce((sum, f) => sum + (f.bounces ?? 0), 0);
    if (bounces6m >= BOUNCE_LIMITS.highAtLeast) bounceSeverity = "high";
    else if (bounces6m >= BOUNCE_LIMITS.mediumAtLeast) bounceSeverity = "medium";
    if (bounceSeverity) {
      reasons.push(
        reason({
          code: "inward_bounces",
          severity: bounceSeverity,
          title: "Inward cheque/ECS bounces",
          detail: `${bounces6m} inward bounce(s) in ${windowPeriod}${groupSource ? ` — Source: Bank Statement ${groupSource}` : ""}.`,
          observed: `${bounces6m} inward bounce(s)`,
          threshold: bounceSeverity === "high" ? `>= ${BOUNCE_LIMITS.highAtLeast} in 6 months` : `${BOUNCE_LIMITS.mediumAtLeast}–${BOUNCE_LIMITS.highAtLeast - 1} in 6 months`,
          period: windowPeriod,
          sourceDocumentId: groupSource ?? window.find((f) => f.bounces && f.bounces > 0)?.sourceDocumentId ?? sourceIds[0] ?? null,
          nextAction: "Ask why payments bounced and check whether the cause is temporary or recurring.",
        }),
      );
    }
  } else {
    reasons.push(
      reason({
        code: "bounces_not_extracted",
        severity: "info",
        title: "Inward bounces not available",
        detail: "One or more verified months have no bounce count; bounce rule was skipped.",
        period: windowPeriod,
        nextAction: "Confirm inward bounces from the bank statements.",
      }),
    );
  }

  /* ---- negative cash-flow months ---- */
  let negativeMonths: number | null = null;
  let negativeSeverity: Severity | null = null;
  if (window.every((f) => f.credits != null && f.debits != null)) {
    negativeMonths = window.filter((f) => (f.debits as bigint) > (f.credits as bigint)).length;
    if (negativeMonths >= NEGATIVE_MONTH_LIMITS.highAtLeast) negativeSeverity = "high";
    else if (negativeMonths >= NEGATIVE_MONTH_LIMITS.mediumAtLeast) negativeSeverity = "medium";
    if (negativeSeverity) {
      reasons.push(
        reason({
          code: "negative_cash_flow_months",
          severity: negativeSeverity,
          title: "Negative cash-flow months",
          detail: `${negativeMonths} month(s) with total debits above total credits in ${windowPeriod}${groupSource ? ` — Source: Bank Statement ${groupSource}` : ""}.`,
          observed: `${negativeMonths} month(s)`,
          threshold: negativeSeverity === "high" ? `>= ${NEGATIVE_MONTH_LIMITS.highAtLeast} in 6 months` : `${NEGATIVE_MONTH_LIMITS.mediumAtLeast}–${NEGATIVE_MONTH_LIMITS.highAtLeast - 1} in 6 months`,
          period: windowPeriod,
          sourceDocumentId: groupSource ?? window.find((f) => f.credits != null && f.debits != null && f.debits > f.credits)?.sourceDocumentId ?? sourceIds[0] ?? null,
          nextAction: "Review monthly outflows and whether timing/seasonality explains the deficit.",
        }),
      );
    }
  } else {
    reasons.push(
      reason({
        code: "cashflow_not_extracted",
        severity: "info",
        title: "Monthly credits/debits not available",
        detail: "One or more verified months have no credits or debits; negative-month rule was skipped.",
        period: windowPeriod,
        nextAction: "Confirm monthly credits and debits from the bank statements.",
      }),
    );
  }

  const allOperatingKnown = window.every((f) => f.operatingCredits != null);
  const totalOperatingCredits = allOperatingKnown ? window.reduce((sum, f) => sum + (f.operatingCredits as bigint), 0n) : null;

  /* ---- EMI burden ---- */
  let totalEmi: bigint | null = null;
  let emiBurdenBps: bigint | null = null;
  let emiSeverity: Severity | null = null;
  const emiKnown = window.every((f) => f.emi != null);
  if (!emiKnown) {
    reasons.push(
      reason({
        code: "emi_not_extracted",
        severity: "info",
        title: "EMI figures not available",
        detail: "One or more verified months have no EMI amount; EMI burden rule was skipped.",
        period: windowPeriod,
        nextAction: "Identify recurring loan EMIs in the bank statement and confirm them.",
      }),
    );
  } else if (!allOperatingKnown) {
    reasons.push(
      reason({
        code: "operating_credits_incomplete",
        severity: "info",
        title: "Operating credits not available",
        detail: "Own-account transfers, loan disbursals, or reversals/refunds are missing for one or more months; EMI burden and trend rules were skipped.",
        period: windowPeriod,
        nextAction: "Confirm the credit classification breakdown from the bank statement.",
      }),
    );
  } else {
    totalEmi = window.reduce((sum, f) => sum + (f.emi as bigint), 0n);
    if (totalOperatingCredits === 0n) {
      reasons.push(
        reason({
          code: "emi_burden_zero_credits",
          severity: "info",
          title: "EMI burden skipped (zero operating credits)",
          detail: `Total operating credits are zero over ${windowPeriod}; EMI burden cannot be divided by zero. Bank credits are not the same as profit.`,
          observed: "0 operating credits",
          threshold: "denominator must be > 0",
          period: windowPeriod,
          nextAction: "Check whether the statement was classified correctly and confirm business inflows.",
        }),
      );
      emiBurdenBps = null;
    } else {
      const credits = totalOperatingCredits as bigint;
      emiBurdenBps = (totalEmi * BPS) / credits; // integer floor; thresholds compare exact cross-products below
      if (totalEmi * BPS > EMI_BURDEN_BPS.highAbove * credits) emiSeverity = "high";
      else if (totalEmi * BPS >= EMI_BURDEN_BPS.mediumAtLeast * credits) emiSeverity = "medium";
      if (emiSeverity) {
        reasons.push(
          reason({
            code: "emi_burden",
            severity: emiSeverity,
            title: "EMI burden",
            detail: `EMI burden is ${(Number(emiBurdenBps) / 100).toFixed(2)}% of operating credits in ${windowPeriod}${groupSource ? ` — Source: Bank Statement ${groupSource}` : ""}. Note: bank credits are not income or profit.`,
            observed: `${(Number(emiBurdenBps) / 100).toFixed(2)}% (EMI ₹${formatPaise(totalEmi)} ÷ operating credits ₹${formatPaise(credits)})`,
            threshold: emiSeverity === "high" ? "> 50%" : "30%–50%",
            period: windowPeriod,
            sourceDocumentId: groupSource ?? window.find((f) => f.emi && f.emi > 0n)?.sourceDocumentId ?? sourceIds[0] ?? null,
            nextAction: "Map existing EMI obligations and assess whether a new loan instalment is affordable.",
          }),
        );
      }
    }
  }

  /* ---- operating credit trend: last 3m vs prior 3m ---- */
  let trendDropBps: bigint | null = null;
  let trendSeverity: Severity | null = null;
  const prior3 = window.slice(0, 3);
  const last3 = window.slice(3, 6);
  const trendKnown = allOperatingKnown;
  if (trendKnown) {
    const priorSum = prior3.reduce((sum, f) => sum + (f.operatingCredits as bigint), 0n);
    const lastSum = last3.reduce((sum, f) => sum + (f.operatingCredits as bigint), 0n);
    const priorLabel = `${monthLabel(prior3[0].key)}–${monthLabel(prior3[2].key)}`;
    const lastLabel = `${monthLabel(last3[0].key)}–${monthLabel(last3[2].key)}`;
    if (priorSum === 0n) {
      reasons.push(
        reason({
          code: "trend_zero_baseline",
          severity: "info",
          title: "Operating credit trend skipped (zero baseline)",
          detail: `Prior 3-month operating credits are zero (${priorLabel}); trend cannot be divided by zero.`,
          observed: "0 prior operating credits",
          threshold: "prior period must be > 0",
          period: `${priorLabel} vs ${lastLabel}`,
          nextAction: "Confirm the earlier months had operating inflows.",
        }),
      );
    } else {
      const drop = priorSum - lastSum;
      trendDropBps = (drop * BPS) / priorSum;
      if (drop * BPS > TREND_DROP_BPS.highAbove * priorSum) trendSeverity = "high";
      else if (drop * BPS >= TREND_DROP_BPS.mediumAtLeast * priorSum) trendSeverity = "medium";
      if (trendSeverity) {
        reasons.push(
          reason({
            code: "operating_credit_trend",
            severity: trendSeverity,
            title: "Declining operating credits",
            detail: `Operating credits fell ${(Number(trendDropBps) / 100).toFixed(2)}% in ${lastLabel} versus ${priorLabel}${groupSource ? ` — Source: Bank Statement ${groupSource}` : ""}.`,
            observed: `${(Number(trendDropBps) / 100).toFixed(2)}% drop (₹${formatPaise(priorSum)} → ₹${formatPaise(lastSum)})`,
            threshold: trendSeverity === "high" ? "> 25% drop" : "10%–25% drop",
            period: `${priorLabel} vs ${lastLabel}`,
            sourceDocumentId: groupSource ?? last3.find((f) => f.sourceDocumentId)?.sourceDocumentId ?? sourceIds[0] ?? null,
            nextAction: "Ask about seasonality, lost buyers, or delayed payments before sizing a loan.",
          }),
        );
      }
    }
  } else if (emiKnown) {
    // already pushed operating_credits_incomplete above
  } else {
    reasons.push(
      reason({
        code: "trend_not_computed",
        severity: "info",
        title: "Operating credit trend not available",
        detail: "Operating credit breakdown is incomplete for one or more months; trend rule was skipped.",
        period: windowPeriod,
        nextAction: "Confirm the credit classification breakdown from the bank statement.",
      }),
    );
  }

  const highReasons = reasons.filter((r) => r.severity === "high");
  const mediumReasons = reasons.filter((r) => r.severity === "medium");
  const band: RiskBand = highReasons.length ? "High concern" : mediumReasons.length ? "Needs work" : "Ready for lender review";

  /* ---- weighted score (only produced when >=6 verified months) ---- */
  const share = (weight: number, severity: Severity | null): number =>
    severity === "high" ? 0 : severity === "medium" ? Math.floor(weight / 2) : weight;
  // Missing inputs earn no points rather than a clean-rule score.
  const cashFlowScore =
    (bounces6m === null ? 0 : share(12, bounceSeverity)) +
    (negativeMonths === null ? 0 : share(12, negativeSeverity)) +
    (trendDropBps === null ? 0 : share(11, trendSeverity));
  const debtScore = emiBurdenBps === null ? 0 : share(25, emiSeverity);
  const complianceScore = (docStatus.kyc ? 4 : 0) + (docStatus.udyam ? 3 : 0) + (docStatus.itr ? 3 : 0);
  const documentsScore = Math.floor((SCORE_WEIGHTS.documents * presentDocs) / REQUIRED_DOCUMENTS.length);
  // GST return data is not extracted yet; keep the component at 0 until GST periods exist rather than inventing a value.
  const gstScore = 0;
  const scoreComponents = {
    cashFlow: cashFlowScore,
    debtCapacity: debtScore,
    gstRevenue: gstScore,
    compliance: complianceScore,
    documents: documentsScore,
  };
  const score = Object.values(scoreComponents).reduce((sum, n) => sum + n, 0);

  const top = highReasons[0] ?? mediumReasons[0] ?? null;
  const monthly = window.map(toMonthlyPoint);

  return {
    band,
    score,
    topReason: top?.detail ?? "No high or medium risk flags found in the verified data.",
    coveragePct,
    documentCompletenessPct,
    verifiedBankMonths,
    needsReviewCount,
    reasons,
    hardFlags: highReasons.map((r) => r.code),
    metrics: {
      generatedAt: now.toISOString(),
      monthly,
      totals: {
        totalOperatingCreditsPaise: paiseToJson(totalOperatingCredits),
        totalEmiPaise: paiseToJson(totalEmi),
        emiBurdenBps: emiBurdenBps == null ? null : emiBurdenBps.toString(),
        operatingCreditTrendDropBps: trendDropBps == null ? null : trendDropBps.toString(),
        inwardBounces6m: bounces6m,
        negativeCashFlowMonths: negativeMonths,
      },
      scoreComponents,
      documentChecklist,
      hasEmiConfirmationPending: window.some((f) => f.emi != null && f.emi > 0n && f.emiConfirmed !== true),
    },
    configVersion: FINANCIAL_CONFIG_VERSION,
    formulaVersion: FINANCIAL_FORMULA_VERSION,
  };
}

function toMonthlyPoint(f: MonthFact): MonthlyPoint {
  return {
    month: f.key,
    periodStart: f.periodStart.toISOString(),
    periodEnd: f.periodEnd.toISOString(),
    sourceDocumentId: f.sourceDocumentId,
    creditsPaise: paiseToJson(f.credits),
    debitsPaise: paiseToJson(f.debits),
    operatingCreditsPaise: paiseToJson(f.operatingCredits),
    totalDebitsPaise: paiseToJson(f.debits),
    emiPaise: paiseToJson(f.emi),
    inwardBounces: f.bounces,
  };
}
