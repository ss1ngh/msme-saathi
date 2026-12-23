/**
 * Document reading. llm_vision asks the configured LLM to classify the image; tesseract runs offline OCR
 * (hin+eng) and classifies the text with keyword rules. If neither is available the client shows a manual type picker.
 */
import path from "node:path";
import fs from "node:fs";
import { getLLM } from "./llm";
import type { Bytes, OCR, OcrResult } from "@saathi/shared";
import { env, DATA_DIR } from "../env";

export const VISION_PROMPT = `This image was uploaded by an Indian micro-enterprise owner to a credit-readiness checklist. Identify the document.
Types: kyc (Aadhaar or PAN card), udyam (Udyam registration certificate), bank (bank statement or passbook), itr (income tax return or acknowledgement), gstc (GST registration certificate), gstr1 (GSTR-1 return), gstr3b (GSTR-3B return), financial_statement (balance sheet or profit & loss statement), cashflow (cash-flow statement), other.
legible=false if the image is blurred, dark or cut off. confidence is 0 to 1.
Return only JSON: {"type":"kyc|udyam|bank|itr|gstc|gstr1|gstr3b|financial_statement|cashflow|other","legible":true,"confidence":0.0,"name":"holder or business name if visible else empty","period":"date or period if visible else empty","last4":"last 4 characters of any ID or account number, else empty","fields":{}}.
Add type-specific fields when visible: bank: {"bank_name":"...","branch":"...","ifsc":"...","account_type":"..."}; udyam: {"industry":"...","enterprise_type":"...","organisation_type":"..."}; kyc: {"document_type":"Aadhaar|PAN"}; itr: {"document_type":"ITR-1..."}; gstc: {"legal_name":"...","trade_name":"...","registration_date":"..."}.
Never return a full ID or account number; return only the last 4 characters in last4.`;

const VISION_FIELD_KEYS = [
  "industry",
  "enterprise_type",
  "organisation_type",
  "business_type",
  "document_type",
  "bank_name",
  "branch",
  "ifsc",
  "account_type",
  "trade_name",
  "legal_name",
  "registration_date",
];

class VisionOCR implements OCR {
  provider = "llm_vision";
  async read(image: Bytes, mime: string): Promise<OcrResult> {
    const llm = getLLM();
    if (!llm) throw new Error("no LLM configured");
    const r = await llm.vision<Record<string, unknown>>(VISION_PROMPT, image, mime);
    const rawFields =
      r.fields && typeof r.fields === "object" && !Array.isArray(r.fields)
        ? (r.fields as Record<string, unknown>)
        : {};
    const fields: Record<string, string> = {};
    for (const key of VISION_FIELD_KEYS) {
      const value = rawFields[key] ?? r[key];
      if (typeof value === "string" && value.trim()) fields[key] = value.trim();
    }
    return {
      type: String(r.type || "other"),
      legible: r.legible !== false,
      confidence: Math.max(0, Math.min(1, Number(r.confidence) || 0)),
      name: r.name ? String(r.name) : undefined,
      period: r.period ? String(r.period) : undefined,
      last4: r.last4 ? String(r.last4) : r.doc_number_last4 ? String(r.doc_number_last4) : undefined,
      ...(Object.keys(fields).length ? { fields } : {}),
    };
  }
}

const clean = (value: string | undefined | null): string | undefined => {
  const text = (value || "").replace(/\s+/g, " ").trim();
  return text || undefined;
};

function firstMatch(raw: string, patterns: RegExp[]): string | undefined {
  for (const pattern of patterns) {
    const match = raw.match(pattern);
    const value = clean(match?.[1]);
    if (value) return value;
  }
  return undefined;
}

function labeled(raw: string, labels: string): string | undefined {
  const pattern = new RegExp(`(?:${labels})\\s*[:\\-]\\s*([^\\n\\r]{2,80})`, "i");
  return firstMatch(raw, [pattern]);
}

function digitsOnly(value: string): string {
  return value.replace(/[^A-Za-z0-9]/g, "");
}

function last4Of(value: string): string | undefined {
  const compact = digitsOnly(value);
  return compact ? compact.slice(-4) : undefined;
}

/** Tesseract's Hindi model often returns Devanagari digits for ASCII digits. */
function normalizeDigits(raw: string): string {
  return raw.replace(/[०-९]/g, (d) => String("०१२३४५६७८९".indexOf(d)));
}

function cleanBranch(value: string | undefined): string | undefined {
  let text = clean(value);
  if (!text) return undefined;
  text = text
    .split(/\s+[-–—]\s+|\s*\|\s*|\s+(?=(?:IFSC|MICR|SWIFT|Account|A\/C|Bank\s*Name|Branch)\b)/i)[0]
    .replace(/[^\p{L}\p{N} .&'()\/,-]/gu, "")
    .replace(/[,\s-]+$/, "")
    .trim();
  if (!text || !/[A-Za-z\u0900-\u097F]{2}/.test(text) || /\d{7,}/.test(text)) return undefined;
  return text.slice(0, 60);
}

function extractName(raw: string, type: string): string | undefined {
  if (type === "bank") {
    const holder = firstMatch(raw, [
      /(?:account\s*holder(?:\s*name)?|a\/c\s*holder(?:\s*name)?|name\s*of\s*(?:the\s*)?account\s*holder|customer\s*name|account\s*name)\s*[:\-]\s*([^\n\r]{3,80})/i,
      /(?:account\s*holder(?:\s*name)?|a\/c\s*holder(?:\s*name)?|customer\s*name)\s+([A-Za-zऀ-ॿ .&]{3,60})/i,
    ]);
    if (holder) return clean(holder.replace(/\s{2,}.*$/, ""));
  }
  const common =
    "(?:account\\s*holder(?:\\s*name)?|holder(?:\\s*name)?|customer\\s*name|applicant\\s*name|name\\s*of\\s*(?:the\\s*)?(?:enterprise|business|unit|applicant)|enterprise\\s*name|business\\s*name|legal\\s*name|trade\\s*name|\\bname\\b|नाम)";
  const patterns =
    type === "bank"
      ? [new RegExp(`${common}\\s*[:\\-]\\s*([^\\n\\r]{3,80})`, "i"), /(?:^|\n)\s*(?:m\/s\.?|mr\.?|mrs\.?|ms\.?)\s+([A-Za-z .]{3,50})/i]
      : [new RegExp(`${common}\\s*[:\\-]\\s*([^\\n\\r]{3,80})`, "i")];
  const value = firstMatch(raw, patterns);
  if (!value) return undefined;
  return clean(value.replace(/\s{2,}.*$/, ""));
}

function extractPeriod(raw: string, type: string): string | undefined {
  if (type === "bank") {
    const range = raw.match(
      /(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})\s*(?:to|till|until|-|–|—)\s*(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})/i,
    );
    if (range) return `${range[1]} to ${range[2]}`;
  }
  const labeledValue = labeled(raw, "statement\\s*period|period|duration|for\\s*the\\s*period|assessment\\s*year|\\ba\\.?\\s*y\\.?");
  if (labeledValue) return clean(labeledValue.replace(/\s{2,}.*$/, ""));
  if (type === "itr") {
    const ay = raw.match(/\b(20\d{2})\s*[-–]\s*(20\d{2}|\d{2})\b/);
    if (ay) return `${ay[1]}–${ay[2]}`;
  }
  return undefined;
}

function extractLast4(raw: string, type: string): string | undefined {
  const compact = raw.replace(/[ \t]+/g, " ");
  const labeledNumber = (labels: string, alphanumeric = false) => {
    const capture = alphanumeric ? "([A-Z0-9][A-Z0-9\\-]{3,24}[A-Z0-9])" : "([0-9][0-9 \\-]{5,22}[0-9])";
    const pattern = new RegExp(`(?:${labels})\\s*[:\\-]?\\s*${capture}`, "i");
    const m = compact.match(pattern);
    return m ? last4Of(m[1]) : undefined;
  };

  if (type === "udyam") {
    const udyam = compact.match(/\bUDYAM[-\s]?[A-Z]{2}[-\s]?\d{2}[-\s]?\d{7}\b/i);
    if (udyam) return last4Of(udyam[0]);
    return labeledNumber("udyam\\s*(?:registration)?\\s*(?:no|number|#)|registration\\s*(?:no|number|#)", true);
  }
  if (type === "gstc") {
    const gstin = compact.match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]\b/i);
    if (gstin) return last4Of(gstin[0]);
    return labeledNumber("gstin|gst\\s*(?:in|number|no)|registration\\s*(?:no|number)", true);
  }
  if (type === "bank") {
    const account = labeledNumber("account\\s*(?:no\\.?|number|#)|a\\/c\\s*(?:no\\.?|number)?|acct\\s*(?:no\\.?|number)");
    if (account) return account;
    const longDigits = compact.match(/\b\d{9,18}\b/);
    if (longDigits) return last4Of(longDigits[0]);
  }
  if (type === "kyc" || type === "itr") {
    const pan = compact.match(/\b[A-Z]{5}\d{4}[A-Z]\b/i);
    if (pan) return last4Of(pan[0]);
    const aadhaar = compact.match(/\b\d{4}[ \t-]?\d{4}[ \t-]?\d{4}\b/);
    if (aadhaar) return last4Of(aadhaar[0]);
  }
  const anyId =
    compact.match(/\b[A-Z]{5}\d{4}[A-Z]\b/i) ||
    compact.match(/\b\d{4}[ \t-]?\d{4}[ \t-]?\d{4}\b/) ||
    compact.match(/\b\d{9,18}\b/);
  return anyId ? last4Of(anyId[0]) : undefined;
}

function extractFields(raw: string, type: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const set = (key: string, value: string | undefined) => {
    const text = clean(value?.replace(/\s{2,}.*$/, ""));
    if (text) fields[key] = text;
  };

  if (type === "bank") {
    const bankLine = raw
      .split(/\r?\n/)
      .map((line) => clean(line))
      .find(
        (line): line is string =>
          Boolean(
            line &&
              line.length <= 60 &&
              /\bbank\b|bank\b/i.test(line) &&
              !/statement|account|ifsc|branch|passbook|name|address|balance|withdrawal|deposit|period/i.test(line),
          ),
      );
    const bank = firstMatch(raw, [
      /(?:bank\s*name|bank)\s*[:\-]\s*([^\n\r]{2,60})/i,
      /\b([A-Z][A-Za-z&. ]{2,40}\s*Bank(?:\s+of\s+[A-Za-z]+)?)\b/i,
    ]) ?? bankLine;
    set("bank_name", bank);
    set("branch", cleanBranch(labeled(raw, "branch\\s*(?:name|address)?|bank\\s*branch")));
    set(
      "ifsc",
      firstMatch(raw, [
        /\b([A-Z]{4}0[A-Z0-9]{6})\b/i,
        /(?:ifsc(?:\s*code)?)\s*[:\-]?\s*([A-Z]{4}0[A-Z0-9]{6})/i,
      ])?.toUpperCase(),
    );
    set("account_type", labeled(raw, "account\\s*type|type\\s*of\\s*account"));
  } else if (type === "udyam") {
    set(
      "industry",
      labeled(raw, "industry|major\\s*activity|business\\s*activity|activity|sector"),
    );
    set(
      "enterprise_type",
      firstMatch(raw, [
        /(?:type\s*of\s*(?:organisation|organization|enterprise)|enterprise\s*type|organisation\s*type|organization\s*type|msme\s*type|enterprise\s*category|enterprise\s*size)\s*[:\-]\s*([^\n\r]{2,60})/i,
        /(?:micro,?\s*small\s*(?:or|and)\s*medium\s*enterprise|msme\s*(?:type|category))\s*[:\-]?\s*([A-Za-z ]{2,30})/i,
      ]),
    );
    set(
      "organisation_type",
      labeled(raw, "type\\s*of\\s*(?:organisation|organization)|organisation\\s*type|organization\\s*type"),
    );
  } else if (type === "kyc") {
    set(
      "document_type",
      /aadhaar|आधार|unique\s*identification/i.test(raw)
        ? "Aadhaar"
        : /permanent\s*account\s*number|\bpan\b/i.test(raw)
          ? "PAN"
          : undefined,
    );
  } else if (type === "itr") {
    set(
      "document_type",
      firstMatch(raw, [/\b(ITR[- ]?[1-7])\b/i, /(income\s*tax\s*return)/i]),
    );
  } else if (type === "gstc") {
    set("legal_name", labeled(raw, "legal\\s*name"));
    set("trade_name", labeled(raw, "trade\\s*name"));
    set("registration_date", labeled(raw, "date\\s*of\\s*registration|registration\\s*date"));
  } else if (type === "cashflow") {
    set("document_type", "Cash-flow statement");
  }
  return fields;
}

/** Keyword classifier for OCR text (exported for tests). */
export function classifyText(rawInput: string): OcrResult {
  const raw = normalizeDigits(rawInput);
  const t = raw.toLowerCase();
  const words = (t.match(/[a-zऀ-ॿ]{3,}/g) || []).length;
  const rules: [string, RegExp][] = [
    ["udyam", /udyam|उद्यम|registration certificate.*msme|msme registration/],
    ["itr", /income tax return|itr-?\d|acknowledg|assessment year|आयकर/],
    ["gstr3b", /gstr[- ]?3b/],
    ["gstr1", /gstr[- ]?1\b|outward supplies/],
    ["gstc", /gstin|goods and services tax|form gst reg|जीएसटी/],
    ["bank", /passbook|statement of account|account statement|ifsc|withdrawal|deposit|balance|पासबुक/],
    ["kyc", /aadhaar|आधार|unique identification|income tax department.*permanent account|permanent account number|\bpan\b/],
    ["cashflow", /cash[- ]?flow|नकदी/],
  ];
  const hit = rules.find(([, r]) => r.test(t));
  const type = hit ? hit[0] : "other";
  const legible = words >= 8;
  const fields = extractFields(raw, type);
  return {
    type,
    legible,
    confidence: !legible ? 0.3 : hit ? 0.8 : 0.5,
    name: extractName(raw, type),
    period: extractPeriod(raw, type),
    last4: extractLast4(raw, type),
    ...(Object.keys(fields).length ? { fields } : {}),
  };
}

class TesseractOCR implements OCR {
  provider = "tesseract";
  async read(image: Bytes): Promise<OcrResult> {
    const { createWorker } = await import("tesseract.js");
    const local = path.join(DATA_DIR, "tessdata");
    fs.mkdirSync(local, { recursive: true });
    const opts: Record<string, unknown> = { cachePath: local };
    if (fs.existsSync(path.join(local, "hin.traineddata.gz")) || fs.existsSync(path.join(local, "hin.traineddata"))) opts.langPath = local;
    const worker = await createWorker(["hin", "eng"], 1, opts);
    try {
      const { data } = await worker.recognize(Buffer.from(image));
      const r = classifyText(data.text || "");
      // Blend in Tesseract's own confidence so a blurry photo is caught.
      const tconf = (data.confidence || 0) / 100;
      if (tconf < 0.45) {
        r.legible = false;
        r.confidence = Math.min(r.confidence, tconf);
      }
      return r;
    } finally {
      await worker.terminate();
    }
  }
}

export function getOCRChain(): OCR[] {
  const want = env("OCR_PROVIDER", "llm_vision");
  const chain: OCR[] = [];
  if (want === "llm_vision" && getLLM()) chain.push(new VisionOCR());
  if (want === "tesseract" || want === "llm_vision") chain.push(new TesseractOCR());
  return chain;
}

export function ocrStatus() {
  const want = env("OCR_PROVIDER", "llm_vision");
  const chain = getOCRChain().map((o) => o.provider);
  return { requested: want, chain: chain.length ? chain : ["manual type picker"], note: "Manual type picker is always the last fallback" };
}
