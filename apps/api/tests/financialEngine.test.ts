import { describe, expect, it } from "vitest";
import {
  computeRisk,
  formatPaise,
  istMonthRange,
  parseRupeeToPaise,
  reconcileBankPeriod,
  type EngineDocument,
  type EnginePeriod,
} from "../src/services/financialEngine";

const ALL_DOCS: EngineDocument[] = [
  { id: "d-kyc", typ: "kyc", status: "recognised" },
  { id: "d-udyam", typ: "udyam", status: "recognised" },
  { id: "d-bank", typ: "bank", status: "recognised" },
  { id: "d-itr", typ: "itr", status: "recognised" },
  { id: "d-gst", typ: "gstr3b", status: "recognised" },
];

function monthPeriod(
  year: number,
  monthIndex0: number,
  overrides: Partial<EnginePeriod> = {},
): EnginePeriod {
  const { periodStart, periodEnd } = istMonthRange(year, monthIndex0);
  const credits = overrides.totalCreditsPaise !== undefined ? overrides.totalCreditsPaise : 10_000_000n;
  const debits = overrides.totalDebitsPaise !== undefined ? overrides.totalDebitsPaise : 5_000_000n;
  const opening = overrides.openingPaise !== undefined ? overrides.openingPaise : 1_000_000n;
  const closing =
    overrides.closingPaise !== undefined
      ? overrides.closingPaise
      : opening != null && credits != null && debits != null
        ? opening + credits - debits
        : null;
  return {
    id: `p-${year}-${monthIndex0}`,
    documentId: "doc-bank",
    kind: "bank",
    periodStart,
    periodEnd,
    status: "verified",
    openingPaise: opening,
    closingPaise: closing,
    totalCreditsPaise: credits,
    totalDebitsPaise: debits,
    ownAccountCreditsPaise: 0n,
    loanDisbursalPaise: 0n,
    reversalsRefundsPaise: 0n,
    emiPaise: 0n,
    inwardBounces: 0,
    presentedDebits: 10,
    ...overrides,
  };
}

/** Six consecutive months (May–Oct 2026) with clean defaults. */
function cleanMonths(overrides: (monthIdx: number) => Partial<EnginePeriod> = () => ({})): EnginePeriod[] {
  return Array.from({ length: 6 }, (_, i) => monthPeriod(2026, 4 + i, overrides(i)));
}

function run(periods: EnginePeriod[], documents: EngineDocument[] = ALL_DOCS) {
  return computeRisk({ periods, documents, now: new Date("2026-12-23T00:00:00Z") });
}

describe("parseRupeeToPaise (exact string money parsing)", () => {
  it("parses Indian comma formats and decimals", () => {
    expect(parseRupeeToPaise("1,25,000.50")).toBe(12_500_050n);
    expect(parseRupeeToPaise("1,234,567.8")).toBe(123_456_780n);
    expect(parseRupeeToPaise("₹ 1,25,000")).toBe(12_500_000n);
    expect(parseRupeeToPaise("Rs. 1,25,000.05")).toBe(12_500_005n);
    expect(parseRupeeToPaise("145230.50")).toBe(14_523_050n);
    expect(parseRupeeToPaise("0.00")).toBe(0n);
    expect(parseRupeeToPaise("0")).toBe(0n);
  });

  it("handles negatives, accounting parentheses, and large values beyond 32-bit", () => {
    expect(parseRupeeToPaise("-500.00")).toBe(-50_000n);
    expect(parseRupeeToPaise("(500.00)")).toBe(-50_000n);
    expect(parseRupeeToPaise("(1,25,000.50)")).toBe(-12_500_050n);
    expect(parseRupeeToPaise("12,34,56,78,901.23")).toBe(1_234_567_890_123n);
    expect(parseRupeeToPaise("9,00,00,00,000.00")).toBe(900_000_000_000n);
  });

  it("returns null for missing or invalid values (never coerces to zero)", () => {
    expect(parseRupeeToPaise(null)).toBeNull();
    expect(parseRupeeToPaise(undefined)).toBeNull();
    expect(parseRupeeToPaise("")).toBeNull();
    expect(parseRupeeToPaise("   ")).toBeNull();
    expect(parseRupeeToPaise("—")).toBeNull();
    expect(parseRupeeToPaise("not a number")).toBeNull();
    expect(parseRupeeToPaise("1,25,000.505")).toBeNull();
    expect(parseRupeeToPaise("NaN")).toBeNull();
    expect(parseRupeeToPaise(Number.NaN)).toBeNull();
    expect(parseRupeeToPaise(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("formats integer paise with Indian grouping", () => {
    expect(formatPaise(12_500_050n)).toBe("1,25,000.50");
    expect(formatPaise(-50_000n)).toBe("-500.00");
    expect(formatPaise(900_000_000_000n)).toBe("9,00,00,00,000.00");
  });
});

describe("bank reconciliation gate", () => {
  it("marks verified only when diff === 0n", () => {
    expect(
      reconcileBankPeriod({
        openingPaise: 1_000_000n,
        totalCreditsPaise: 5_000_000n,
        totalDebitsPaise: 2_000_000n,
        closingPaise: 4_000_000n,
      }),
    ).toEqual({ status: "verified", diffPaise: 0n, reason: "ok" });
  });

  it("marks needs_review when diff !== 0n", () => {
    expect(
      reconcileBankPeriod({
        openingPaise: 1_000_000n,
        totalCreditsPaise: 5_000_000n,
        totalDebitsPaise: 2_000_000n,
        closingPaise: 4_000_001n,
      }),
    ).toEqual({ status: "needs_review", diffPaise: -1n, reason: "reconciliation_failed" });
  });

  it("keeps missing fields as needs_review (missing is not zero)", () => {
    expect(
      reconcileBankPeriod({
        openingPaise: null,
        totalCreditsPaise: 5_000_000n,
        totalDebitsPaise: 2_000_000n,
        closingPaise: 3_000_000n,
      }),
    ).toEqual({ status: "needs_review", diffPaise: null, reason: "missing_fields" });
  });
});

describe("risk engine bands and thresholds", () => {
  it("returns Insufficient data below 6 verified bank months and excludes needs_review", () => {
    const periods = cleanMonths().slice(0, 5);
    periods.push(monthPeriod(2026, 9, { status: "needs_review" }));
    const result = run(periods);
    expect(result.band).toBe("Insufficient data");
    expect(result.verifiedBankMonths).toBe(5);
    expect(result.needsReviewCount).toBe(1);
    expect(result.score).toBeNull();
    expect(result.coveragePct).toBe(83);
    expect(result.reasons.some((r) => r.code === "insufficient_bank_months")).toBe(true);
  });

  it("returns Ready for lender review when 6 clean verified months and all documents are present", () => {
    const result = run(cleanMonths());
    expect(result.band).toBe("Ready for lender review");
    expect(result.verifiedBankMonths).toBe(6);
    expect(result.hardFlags).toEqual([]);
    expect(result.score).toBeGreaterThan(0);
    expect(result.metrics.monthly).toHaveLength(6);
  });

  it("inward bounces: 1–2 Medium, >=3 High", () => {
    expect(run(cleanMonths((i) => (i === 0 ? { inwardBounces: 1 } : {}))).band).toBe("Needs work");
    expect(run(cleanMonths((i) => (i === 0 ? { inwardBounces: 2 } : {}))).band).toBe("Needs work");
    const high = run(cleanMonths((i) => (i === 0 ? { inwardBounces: 3 } : {})));
    expect(high.band).toBe("High concern");
    expect(high.hardFlags).toContain("inward_bounces");
  });

  it("negative cash-flow months: 1–2 Medium, >=3 High", () => {
    const one = run(cleanMonths((i) => (i === 0 ? { totalDebitsPaise: 10_000_001n } : {})));
    expect(one.band).toBe("Needs work");
    const two = run(cleanMonths((i) => (i < 2 ? { totalDebitsPaise: 10_000_001n } : {})));
    expect(two.band).toBe("Needs work");
    const three = run(cleanMonths((i) => (i < 3 ? { totalDebitsPaise: 10_000_001n } : {})));
    expect(three.band).toBe("High concern");
    expect(three.hardFlags).toContain("negative_cash_flow_months");
  });

  it("EMI burden boundaries: 29.99% none, 30% & 50% Medium, >50% High", () => {
    // Credits 10,000,000 paise/month -> 60,000,000 over 6 months.
    const at = (emiPerMonth: bigint) => run(cleanMonths(() => ({ emiPaise: emiPerMonth })));
    expect(at(2_999_000n).band).toBe("Ready for lender review"); // 29.99%
    expect(at(3_000_000n).band).toBe("Needs work"); // 30.00%
    const mid = at(3_000_000n);
    expect(mid.reasons.find((r) => r.code === "emi_burden")?.severity).toBe("medium");
    expect(at(5_000_000n).band).toBe("Needs work"); // 50.00%
    const high = at(5_001_000n); // 50.01%
    expect(high.band).toBe("High concern");
    expect(high.hardFlags).toContain("emi_burden");
  });

  it("EMI burden guards operatingCredits === 0n and flags it instead of dividing by zero", () => {
    const zeroCredits = cleanMonths(() => ({
      openingPaise: 0n,
      closingPaise: 0n,
      totalCreditsPaise: 0n,
      totalDebitsPaise: 0n,
      emiPaise: 0n,
    }));
    const result = run(zeroCredits);
    expect(result.band).toBe("Ready for lender review");
    expect(result.reasons.some((r) => r.code === "emi_burden_zero_credits" && r.severity === "info")).toBe(true);
    expect(result.metrics.totals.emiBurdenBps).toBeNull();
  });

  it("operating credit trend: 9.99% none, 10% & 25% Medium, >25% High", () => {
    const drop = (lastSum: bigint) => {
      // prior 3 months at 10,000,000 each; last 3 months sum to lastSum.
      const base = lastSum / 3n;
      const rem = lastSum - base * 3n;
      return run(
        cleanMonths((i) => (i < 3 ? {} : { totalCreditsPaise: base + (i === 3 ? rem : 0n) })),
      );
    };
    expect(drop(27_003_000n).band).toBe("Ready for lender review"); // 9.99%
    const ten = drop(27_000_000n); // 10%
    expect(ten.band).toBe("Needs work");
    expect(ten.reasons.find((r) => r.code === "operating_credit_trend")?.severity).toBe("medium");
    expect(drop(22_500_000n).band).toBe("Needs work"); // 25%
    const high = drop(22_497_000n); // 25.01%
    expect(high.band).toBe("High concern");
    expect(high.hardFlags).toContain("operating_credit_trend");
  });

  it("skips trend when the prior 3-month baseline is zero", () => {
    const result = run(
      cleanMonths((i) =>
        i < 3
          ? { openingPaise: 0n, closingPaise: 5_000_000n, totalCreditsPaise: 0n, totalDebitsPaise: 0n }
          : {},
      ),
    );
    expect(result.reasons.some((r) => r.code === "trend_zero_baseline")).toBe(true);
    expect(result.band).toBe("Ready for lender review");
  });

  it("flags missing documents and excludes template placeholders", () => {
    const noItr = ALL_DOCS.filter((d) => d.typ !== "itr");
    const missing = run(cleanMonths(), noItr);
    expect(missing.band).toBe("Needs work");
    expect(missing.reasons.some((r) => r.code === "missing_itr")).toBe(true);
    expect(missing.documentCompletenessPct).toBe(80);

    const templateOnly = [...noItr, { id: "d-template", typ: "itr", status: "template" }];
    const stillMissing = run(cleanMonths(), templateOnly);
    expect(stillMissing.band).toBe("Needs work");
    expect(stillMissing.reasons.some((r) => r.code === "missing_itr")).toBe(true);
  });

  it("accepts GST registration certificate as GST documentation", () => {
    const gstcOnly = ALL_DOCS.filter((d) => d.typ !== "gstr3b");
    gstcOnly.push({ id: "d-gstc", typ: "gstc", status: "recognised" });
    const result = run(cleanMonths(), gstcOnly);
    expect(result.reasons.some((r) => r.code === "missing_gstreturns")).toBe(false);
    expect(result.metrics.documentChecklist.find((d) => d.key === "gstreturns")?.status).toBe("present");
  });

  it("never scores with fewer than 6 verified months even when all documents exist", () => {
    const result = run(cleanMonths().slice(0, 4));
    expect(result.band).toBe("Insufficient data");
    expect(result.score).toBeNull();
  });

  it("treats null EMI/bounce fields as unknown rather than zero", () => {
    const result = run(
      cleanMonths((i) =>
        i === 0 ? { emiPaise: null, inwardBounces: null } : {},
      ),
    );
    expect(result.reasons.some((r) => r.code === "emi_not_extracted")).toBe(true);
    expect(result.reasons.some((r) => r.code === "bounces_not_extracted")).toBe(true);
  });
});
