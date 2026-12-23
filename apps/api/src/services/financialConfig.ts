/** Versioned deterministic rules for the Financial Advisory risk engine. */
export const FINANCIAL_CONFIG_VERSION = "financial-rules-2026-12-v1";
export const FINANCIAL_FORMULA_VERSION = "v1";

export const MIN_VERIFIED_BANK_MONTHS = 6;
export const BPS = 10000n;

export const BOUNCE_LIMITS = { highAtLeast: 3, mediumAtLeast: 1 };
export const NEGATIVE_MONTH_LIMITS = { highAtLeast: 3, mediumAtLeast: 1 };
/** EMI burden = totalEmi / totalOperatingCredits, in basis points. */
export const EMI_BURDEN_BPS = { highAbove: 5000n, mediumAtLeast: 3000n };
/** Operating-credit drop = (prior3 - last3) / prior3, in basis points. */
export const TREND_DROP_BPS = { highAbove: 2500n, mediumAtLeast: 1000n };

export const SCORE_WEIGHTS = { cashFlow: 35, debtCapacity: 25, gstRevenue: 20, compliance: 10, documents: 10 } as const;

export const RISK_BANDS = ["Ready for lender review", "Needs work", "High concern", "Insufficient data"] as const;
export type RiskBand = (typeof RISK_BANDS)[number];

export const REQUIRED_DOCUMENTS = [
  { key: "kyc", label: "KYC (Aadhaar/PAN)" },
  { key: "udyam", label: "Udyam registration" },
  { key: "bank", label: "Bank statement" },
  { key: "itr", label: "Income tax return" },
  { key: "gstreturns", label: "GST returns (GSTR-1/3B)" },
] as const;

export const EXTRACTION_CONFIDENCE_MIN = 0.6;
