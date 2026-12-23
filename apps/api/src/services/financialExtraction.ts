/**
 * Bank statement extraction pipeline. The LLM only extracts raw values as exact rupee strings into strict JSON;
 * all parsing, reconciliation, storage and risk calculation happens here in integer paise.
 */
import crypto from "node:crypto";
import { db } from "../db";
import { audit } from "../server/events";
import { maskText } from "@saathi/shared";
import { getLLM } from "../providers/llm";
import { EXTRACTION_CONFIDENCE_MIN, FINANCIAL_FORMULA_VERSION } from "./financialConfig";
import { istMonthRange, monthKey, parseRupeeToPaise, reconcileBankPeriod } from "./financialEngine";
import { extractPdfText } from "./pdfText";
import { recomputeRiskSnapshot } from "./financialSnapshots";

export const EXTRACTION_PROMPT = `You extract factual monthly aggregates from an Indian MSME bank statement for credit-readiness analysis.
Return ONLY one JSON object with this exact shape:
{
  "document_type": "bank_statement | other",
  "confidence": 0.0,
  "statement": {
    "period_start": "YYYY-MM-DD", "period_end": "YYYY-MM-DD",
    "opening": "0.00", "closing": "0.00", "total_credits": "0.00", "total_debits": "0.00"
  },
  "months": [
    {
      "period_start": "YYYY-MM-DD", "period_end": "YYYY-MM-DD",
      "opening": "0.00", "closing": "0.00", "total_credits": "0.00", "total_debits": "0.00",
      "own_account_credits": "0.00", "loan_disbursals": "0.00", "reversals_refunds": "0.00",
      "emi": "0.00", "inward_bounces": 0, "presented_debits": 0
    }
  ]
}
Rules:
- Every money value MUST be a string with exactly two decimals, no commas, no currency symbol, e.g. "145230.50". Use minus for negatives.
- Use null for any value that is not clearly visible or cannot be determined. Never turn missing data into 0.
- Use "0.00" (or 0 for counts) only when the statement clearly shows none.
- One entry per calendar month covered by the statement. period_start is the first day and period_end is the last day of that month.
- own_account_credits = credits transferred between the account holder's own accounts; loan_disbursals = loan amounts credited; reversals_refunds = reversed/refunded credits. operating credits = total_credits - own_account_credits - loan_disbursals - reversals_refunds.
- emi = sum of loan EMI debits in the month. inward_bounces = count of inward cheque/ECS/ACH/NACH returns or bounces. presented_debits = count of debit transactions presented in the month.
- confidence is 0 to 1 for the overall extraction.
- Do NOT include names, account numbers, PAN, Aadhaar, addresses, phone numbers, or transaction narrations in the output. Only the aggregates above.`;

interface RawMonth {
  period_start?: unknown;
  period_end?: unknown;
  opening?: unknown;
  closing?: unknown;
  total_credits?: unknown;
  total_debits?: unknown;
  own_account_credits?: unknown;
  loan_disbursals?: unknown;
  reversals_refunds?: unknown;
  emi?: unknown;
  inward_bounces?: unknown;
  presented_debits?: unknown;
}

interface RawExtraction {
  document_type?: unknown;
  confidence?: unknown;
  statement?: {
    period_start?: unknown;
    period_end?: unknown;
    opening?: unknown;
    closing?: unknown;
    total_credits?: unknown;
    total_debits?: unknown;
  } | null;
  months?: unknown;
}

type FailureReason =
  | "unconfigured"
  | "password_protected"
  | "corrupt"
  | "unsupported"
  | "duplicate"
  | "overlap"
  | "low_confidence"
  | "missing_period"
  | "reconciliation_failed"
  | "scanned_pdf"
  | "missing_fields"
  | "llm_failed";

function parseDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const m = value.trim().match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return new Date(Date.UTC(year, month - 1, 1));
}

function asInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim());
  return null;
}

function asConfidence(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function safeReason(error: unknown): FailureReason {
  const name = (error as { name?: string } | null)?.name || "";
  const code = (error as { code?: string } | null)?.code || "";
  if (/refusal/i.test(name) || /refusal/i.test(code)) return "unsupported";
  return "llm_failed";
}

async function setExtractionState(
  documentId: string,
  sessionId: string,
  data: {
    status: string;
    failureReason?: FailureReason | null;
    duplicateOfId?: string | null;
    contentHash?: string | null;
    extractionMethod?: string | null;
    extractorModel?: string | null;
    confidence?: number | null;
    periodStart?: Date | null;
    periodEnd?: Date | null;
    openingPaise?: bigint | null;
    closingPaise?: bigint | null;
    totalCreditsPaise?: bigint | null;
    totalDebitsPaise?: bigint | null;
    reconciliationDiffPaise?: bigint | null;
    statementMonthCount?: number;
  },
) {
  await db.documentExtraction.upsert({
    where: { documentId },
    create: { documentId, sessionId, ...data },
    update: data,
  });
  await audit({
    sessionId,
    actor: "system",
    action: "financial",
    step: "extract",
    result: `document ${documentId}: status=${data.status}${data.failureReason ? ` reason=${data.failureReason}` : ""} months=${data.statementMonthCount ?? 0}`,
    ok: data.status === "verified",
  });
}

/**
 * Extract a bank statement from the in-memory upload buffer and persist verified periods.
 * Never throws to the upload caller; failures leave a needs_review extraction row.
 */
export async function extractBankStatement(args: {
  documentId: string;
  sessionId: string;
  buffer: Buffer;
  mime: string;
  method?: string;
}): Promise<void> {
  const { documentId, sessionId, buffer, mime } = args;
  const contentHash = crypto.createHash("sha256").update(buffer).digest("hex");
  try {
    const duplicate = await db.documentExtraction.findFirst({
      where: { sessionId, contentHash, documentId: { not: documentId }, status: { in: ["verified", "needs_review"] } },
      select: { documentId: true },
    });
    if (duplicate) {
      await db.financialPeriod.deleteMany({ where: { documentId } });
      await setExtractionState(documentId, sessionId, {
        status: "needs_review",
        failureReason: "duplicate",
        duplicateOfId: duplicate.documentId,
        contentHash,
        extractionMethod: args.method ?? null,
        statementMonthCount: 0,
      });
      await recomputeRiskSnapshot(sessionId).catch(() => null);
      return;
    }

    const llm = getLLM("financial");
    if (!llm) {
      await db.financialPeriod.deleteMany({ where: { documentId } });
      await setExtractionState(documentId, sessionId, {
        status: "needs_review",
        failureReason: "unconfigured",
        contentHash,
        extractionMethod: args.method ?? null,
      });
      await recomputeRiskSnapshot(sessionId).catch(() => null);
      return;
    }

    let raw: RawExtraction;
    let extractionMethod: string;
    let extractorModel: string;
    if (mime === "application/pdf") {
      const pdf = await extractPdfText(buffer);
      if (!pdf.ok) {
        await db.financialPeriod.deleteMany({ where: { documentId } });
        await setExtractionState(documentId, sessionId, {
          status: "needs_review",
          failureReason: pdf.reason,
          contentHash,
          extractionMethod: "pdf_text_llm",
          statementMonthCount: 0,
        });
        await recomputeRiskSnapshot(sessionId).catch(() => null);
        return;
      }
      const safeText = maskText(pdf.text);
      try {
        raw = await llm.json<RawExtraction>(`${EXTRACTION_PROMPT}\n\nBANK STATEMENT TEXT (PII masked where detectable):\n${safeText}`, {
          maxTokens: 8000,
          timeoutMs: 60_000,
        });
        extractionMethod = "pdf_text_llm";
        extractorModel = llm.model("answer");
      } catch (error) {
        await db.financialPeriod.deleteMany({ where: { documentId } });
        await setExtractionState(documentId, sessionId, {
          status: "needs_review",
          failureReason: safeReason(error),
          contentHash,
          extractionMethod: "pdf_text_llm",
          extractorModel: llm.model("answer"),
          statementMonthCount: 0,
        });
        await recomputeRiskSnapshot(sessionId).catch(() => null);
        return;
      }
    } else if (mime.startsWith("image/")) {
      try {
        raw = await llm.vision<RawExtraction>(EXTRACTION_PROMPT, buffer, mime, { maxTokens: 8000, timeoutMs: 60_000 });
        extractionMethod = "vision_llm";
        extractorModel = llm.model("answer");
      } catch (error) {
        await db.financialPeriod.deleteMany({ where: { documentId } });
        await setExtractionState(documentId, sessionId, {
          status: "needs_review",
          failureReason: safeReason(error),
          contentHash,
          extractionMethod: "vision_llm",
          extractorModel: llm.model("answer"),
          statementMonthCount: 0,
        });
        await recomputeRiskSnapshot(sessionId).catch(() => null);
        return;
      }
    } else {
      await setExtractionState(documentId, sessionId, {
        status: "needs_review",
        failureReason: "unsupported",
        contentHash,
        extractionMethod: args.method ?? null,
      });
      await recomputeRiskSnapshot(sessionId).catch(() => null);
      return;
    }

    const confidence = asConfidence(raw?.confidence);
    const rawMonths = Array.isArray(raw?.months) ? (raw.months as RawMonth[]) : [];
    const rawStatement = raw?.statement ?? null;
    const isBank = raw?.document_type === "bank_statement" || (!raw?.document_type && rawMonths.length > 0);

    if (!isBank || rawMonths.length === 0) {
      await db.financialPeriod.deleteMany({ where: { documentId } });
      await setExtractionState(documentId, sessionId, {
        status: "needs_review",
        failureReason: !isBank ? "unsupported" : "missing_period",
        contentHash,
        extractionMethod,
        extractorModel,
        confidence,
        statementMonthCount: 0,
      });
      await recomputeRiskSnapshot(sessionId).catch(() => null);
      return;
    }

    // Normalise each row to a complete calendar month; reject duplicates.
    const monthMap = new Map<string, {
      periodStart: Date;
      periodEnd: Date;
      opening: bigint | null;
      closing: bigint | null;
      credits: bigint | null;
      debits: bigint | null;
      own: bigint | null;
      loan: bigint | null;
      reversals: bigint | null;
      emi: bigint | null;
      bounces: number | null;
      presented: number | null;
    }>();
    let badMonth = false;
    for (const rm of rawMonths) {
      const start = parseDate(rm?.period_start);
      if (!start) {
        badMonth = true;
        continue;
      }
      const range = istMonthRange(start.getUTCFullYear(), start.getUTCMonth());
      if (monthMap.has(range.key)) {
        badMonth = true;
        continue;
      }
      monthMap.set(range.key, {
        periodStart: range.periodStart,
        periodEnd: range.periodEnd,
        opening: parseRupeeToPaise(rm?.opening),
        closing: parseRupeeToPaise(rm?.closing),
        credits: parseRupeeToPaise(rm?.total_credits),
        debits: parseRupeeToPaise(rm?.total_debits),
        own: parseRupeeToPaise(rm?.own_account_credits),
        loan: parseRupeeToPaise(rm?.loan_disbursals),
        reversals: parseRupeeToPaise(rm?.reversals_refunds),
        emi: parseRupeeToPaise(rm?.emi),
        bounces: asInt(rm?.inward_bounces),
        presented: asInt(rm?.presented_debits),
      });
    }

    const months = [...monthMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, m]) => ({ key, ...m }));
    if (months.length === 0) {
      await db.financialPeriod.deleteMany({ where: { documentId } });
      await setExtractionState(documentId, sessionId, {
        status: "needs_review",
        failureReason: "missing_period",
        contentHash,
        extractionMethod,
        extractorModel,
        confidence,
        statementMonthCount: 0,
      });
      await recomputeRiskSnapshot(sessionId).catch(() => null);
      return;
    }

    // Statement-level reconciliation, deriving totals from months when the statement block omits them.
    const allCreditsKnown = months.every((m) => m.credits != null);
    const allDebitsKnown = months.every((m) => m.debits != null);
    const first = months[0];
    const last = months[months.length - 1];
    const statementOpening = parseRupeeToPaise(rawStatement?.opening) ?? first.opening;
    const statementClosing = parseRupeeToPaise(rawStatement?.closing) ?? last.closing;
    const statementCredits = parseRupeeToPaise(rawStatement?.total_credits) ?? (allCreditsKnown ? months.reduce((s, m) => s + (m.credits as bigint), 0n) : null);
    const statementDebits = parseRupeeToPaise(rawStatement?.total_debits) ?? (allDebitsKnown ? months.reduce((s, m) => s + (m.debits as bigint), 0n) : null);

    const statementRecon = reconcileBankPeriod({
      openingPaise: statementOpening,
      totalCreditsPaise: statementCredits,
      totalDebitsPaise: statementDebits,
      closingPaise: statementClosing,
    });

    // Contiguity + monthly opening/closing chain.
    let chainOk = true;
    for (let i = 0; i < months.length; i++) {
      const m = months[i];
      if (i > 0) {
        const prev = months[i - 1];
        const [py, pm] = prev.key.split("-").map(Number);
        const expected = monthKey(new Date(Date.UTC(py, pm, 1))); // next month
        if (expected !== m.key) chainOk = false;
        if (prev.closing != null && m.opening != null && prev.closing !== m.opening) chainOk = false;
      }
    }

    const monthlyRecons = months.map((m) => reconcileBankPeriod({ openingPaise: m.opening, totalCreditsPaise: m.credits, totalDebitsPaise: m.debits, closingPaise: m.closing }));
    // Monthly rows with missing balances are covered by the statement-level gate; a present-but-wrong balance still fails.
    const monthlyAllOk = monthlyRecons.every((r) => r.status === "verified" || r.reason === "missing_fields");

    // Overlap with another document's bank months for this session.
    const overlap = await db.financialPeriod.findFirst({
      where: {
        sessionId,
        kind: "bank",
        documentId: { not: documentId },
        periodStart: { in: months.map((m) => m.periodStart) },
      },
      select: { id: true, documentId: true, periodStart: true },
    });

    let failure: FailureReason | null = null;
    if (badMonth) failure = "missing_period";
    else if (confidence < EXTRACTION_CONFIDENCE_MIN) failure = "low_confidence";
    else if (!chainOk) failure = "reconciliation_failed";
    else if (statementRecon.status !== "verified" || !monthlyAllOk) failure = statementRecon.reason === "missing_fields" ? "missing_fields" : "reconciliation_failed";
    else if (overlap) failure = "overlap";

    const verified = failure === null;
    const status = verified ? "verified" : "needs_review";

    // Persist periods in one transaction; unverified rows are stored for counsellor review but excluded from scoring.
    await db.$transaction(async (tx) => {
      await tx.financialPeriod.deleteMany({ where: { documentId } });
      for (let i = 0; i < months.length; i++) {
        const m = months[i];
        const monthlyDiff = monthlyRecons[i]?.diffPaise ?? null;
        await tx.financialPeriod.create({
          data: {
            sessionId,
            documentId,
            kind: "bank",
            periodStart: m.periodStart,
            periodEnd: m.periodEnd,
            openingPaise: m.opening,
            closingPaise: m.closing,
            totalCreditsPaise: m.credits,
            totalDebitsPaise: m.debits,
            ownAccountCreditsPaise: m.own,
            loanDisbursalPaise: m.loan,
            reversalsRefundsPaise: m.reversals,
            emiPaise: m.emi,
            inwardBounces: m.bounces,
            presentedDebits: m.presented,
            reconciliationDiffPaise: verified ? monthlyDiff : monthlyDiff ?? statementRecon.diffPaise,
            status,
            confidence,
            extractionMethod,
            formulaVersion: FINANCIAL_FORMULA_VERSION,
            computedAt: new Date(),
          },
        });
      }
      await tx.documentExtraction.upsert({
        where: { documentId },
        create: {
          documentId,
          sessionId,
          status,
          failureReason: failure,
          contentHash,
          extractionMethod,
          extractorModel,
          confidence,
          periodStart: first.periodStart,
          periodEnd: last.periodEnd,
          openingPaise: statementOpening,
          closingPaise: statementClosing,
          totalCreditsPaise: statementCredits,
          totalDebitsPaise: statementDebits,
          reconciliationDiffPaise: statementRecon.diffPaise,
          statementMonthCount: months.length,
        },
        update: {
          status,
          failureReason: failure,
          duplicateOfId: null,
          contentHash,
          extractionMethod,
          extractorModel,
          confidence,
          periodStart: first.periodStart,
          periodEnd: last.periodEnd,
          openingPaise: statementOpening,
          closingPaise: statementClosing,
          totalCreditsPaise: statementCredits,
          totalDebitsPaise: statementDebits,
          reconciliationDiffPaise: statementRecon.diffPaise,
          statementMonthCount: months.length,
        },
      });
    });

    await audit({
      sessionId,
      actor: "system",
      action: "financial",
      step: "extract",
      result: `document ${documentId}: status=${status}${failure ? ` reason=${failure}` : ""} months=${months.length}`,
      ok: verified,
    });
    await recomputeRiskSnapshot(sessionId).catch(() => null);
  } catch (error) {
    // Never surface raw model output or statement contents in logs.
    await db.financialPeriod.deleteMany({ where: { documentId } }).catch(() => null);
    await setExtractionState(documentId, sessionId, {
      status: "needs_review",
      failureReason: "llm_failed",
      contentHash,
      extractionMethod: args.method ?? null,
      statementMonthCount: 0,
    }).catch(() => null);
    await recomputeRiskSnapshot(sessionId).catch(() => null);
    void error;
  }
}
