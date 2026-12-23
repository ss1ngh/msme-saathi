/** Reviewed counsellor playbook content. Every row has a source_url and last_verified date. */
import { db } from "../db";

const VERIFIED_ON = new Date("2026-12-23T00:00:00.000Z");
const VERSION = "advisory-2026-12-v1";

type Seed = { slug: string; sector: string | null; category: string; title: string; body: string; sourceUrl: string; sortOrder: number };

const UNIVERSAL: Seed[] = [
  {
    slug: "universal-no-otp-no-approval-promise",
    sector: null,
    category: "universal_rule",
    title: "Never promise approval or ask for OTP/PIN/passwords",
    body: "Counsellors explain readiness and next steps; they do not approve or reject loans. Never ask an MSME for an OTP, PIN, password, or full card/account credentials.",
    sourceUrl: "https://www.rbi.org.in/",
    sortOrder: 1,
  },
  {
    slug: "universal-six-to-twelve-months-bank",
    sector: null,
    category: "universal_rule",
    title: "Collect 6–12 months of bank statements before loan sizing",
    body: "Ask for 6–12 continuous months of the business bank statement before discussing loan size. Exclude own-account transfers, loan disbursals, reversals, and refunds when checking operating cash flow. Bank credits are not the same as profit.",
    sourceUrl: "https://www.rbi.org.in/",
    sortOrder: 2,
  },
  {
    slug: "universal-name-consistency",
    sector: null,
    category: "universal_rule",
    title: "Cross-check names across KYC, Udyam and bank records",
    body: "Compare the applicant/owner name and business name across KYC, Udyam, GST and bank documents. Flag spelling or entity-type mismatches for correction before submitting to a lender.",
    sourceUrl: "https://udyamregistration.gov.in/",
    sortOrder: 3,
  },
  {
    slug: "universal-udyam-classification",
    sector: null,
    category: "universal_rule",
    title: "Udyam classification (effective April 2025)",
    body: "Micro: investment ≤ ₹2.5 Cr and turnover ≤ ₹10 Cr. Small: investment ≤ ₹25 Cr and turnover ≤ ₹100 Cr. Medium: investment ≤ ₹125 Cr and turnover ≤ ₹500 Cr. Export turnover is excluded from turnover. Udyam registration is free at udyamregistration.gov.in.",
    sourceUrl: "https://udyamregistration.gov.in/",
    sortOrder: 4,
  },
  {
    slug: "universal-delayed-payments",
    sector: null,
    category: "universal_rule",
    title: "Delayed payments: 45-day protection for Micro & Small",
    body: "Micro and Small enterprises have a 45-day payment protection under the MSMED Act. Guide delayed-payment cases to MSME Samadhaan or TReDS. Verify the buyer and invoice details before filing.",
    sourceUrl: "https://samadhaan.msme.gov.in/",
    sortOrder: 5,
  },
  {
    slug: "scheme-pmmy-mudra",
    sector: null,
    category: "scheme",
    title: "PMMY / Mudra loans — may be eligible",
    body: "Label as 'may be eligible': Shishu up to ₹50,000; Kishor ₹50,000–₹5 lakh; Tarun ₹5–₹10 lakh; Tarun Plus ₹10–₹20 lakh for borrowers who have repaid a Tarun loan. Final eligibility is decided by the lender.",
    sourceUrl: "https://www.mudra.org.in/",
    sortOrder: 10,
  },
  {
    slug: "scheme-cgtmse",
    sector: null,
    category: "scheme",
    title: "CGTMSE collateral-free guarantee — may be eligible",
    body: "Label as 'may be eligible': CGTMSE provides credit guarantee cover enabling collateral-free loans up to ₹10 crore through member lending institutions. Final eligibility and cover are decided by the lender and CGTMSE.",
    sourceUrl: "https://www.cgtmse.in/",
    sortOrder: 11,
  },
];

function sectorSeeds(): Seed[] {
  const sectors: Array<{ key: string; risk: string; docs: string; question: string }> = [
    {
      key: "handloom",
      risk: "Seasonal and festival-linked demand, weaver cluster competition, and delayed payments from buyers/traders.",
      docs: "Udyam certificate, 12-month bank statement, buyer invoices or GST returns if registered, and any handloom cluster/weaver ID.",
      question: "Which months are your peak sales, who are your top buyers, and how long do they usually take to pay?",
    },
    {
      key: "food",
      risk: "FSSAI licence compliance, spoilage/wastage, seasonal raw-material prices, and cash-heavy daily sales.",
      docs: "FSSAI licence, Udyam certificate, 12-month bank statement, GST returns if registered, and supplier bills.",
      question: "What is your monthly wastage, do you sell on credit, and is your FSSAI licence current?",
    },
    {
      key: "retail",
      risk: "Thin margins, unsold inventory, dependence on a few suppliers, and UPI/cash mix understating sales.",
      docs: "Udyam certificate, 12-month bank statement, GST returns if registered, rent agreement, and inventory/supplier statements.",
      question: "How much stock is sitting unsold, what is your average margin, and do your bank credits match actual sales?",
    },
    {
      key: "services",
      risk: "Client concentration, delayed receivables, and revenue that varies with project cycles.",
      docs: "Udyam certificate, 12-month bank statement, ITR, invoices/contracts, and GST returns if registered.",
      question: "Who are your top clients, what are your payment terms, and how old are your unpaid invoices?",
    },
    {
      key: "mfg",
      risk: "Working-capital cycles, power/raw-material costs, machinery EMI load, and buyer payment delays.",
      docs: "Udyam certificate, 12-month bank statement, ITR, GST returns, and machinery loan/EMI statements.",
      question: "What is your order pipeline, existing machinery EMI, and how much raw material do you hold at peak?",
    },
  ];
  const out: Seed[] = [];
  let order = 20;
  for (const s of sectors) {
    out.push(
      {
        slug: `sector-${s.key}-risk`,
        sector: s.key,
        category: "sector_risk",
        title: `${s.key} — typical risks`,
        body: s.risk,
        sourceUrl: "https://udyamregistration.gov.in/",
        sortOrder: order++,
      },
      {
        slug: `sector-${s.key}-missing-docs`,
        sector: s.key,
        category: "missing_docs",
        title: `${s.key} — documents to check`,
        body: s.docs,
        sourceUrl: "https://udyamregistration.gov.in/",
        sortOrder: order++,
      },
      {
        slug: `sector-${s.key}-discovery`,
        sector: s.key,
        category: "discovery_question",
        title: `${s.key} — discovery question`,
        body: s.question,
        sourceUrl: "https://udyamregistration.gov.in/",
        sortOrder: order++,
      },
    );
  }
  return out;
}

export async function seedAdvisoryContent(): Promise<number> {
  const rows = [...UNIVERSAL, ...sectorSeeds()];
  for (const row of rows) {
    await db.advisoryContent.upsert({
      where: { slug: row.slug },
      create: {
        slug: row.slug,
        sector: row.sector,
        category: row.category,
        title: row.title,
        body: row.body,
        sourceUrl: row.sourceUrl,
        lastVerified: VERIFIED_ON,
        version: VERSION,
        reviewedBy: "counsellor-playbook-v1",
        active: true,
        sortOrder: row.sortOrder,
      },
      update: {
        sector: row.sector,
        category: row.category,
        title: row.title,
        body: row.body,
        sourceUrl: row.sourceUrl,
        lastVerified: VERIFIED_ON,
        version: VERSION,
        active: true,
        sortOrder: row.sortOrder,
      },
    });
  }
  return rows.length;
}
