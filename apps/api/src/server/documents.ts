/** Document upload handling (S2): legibility gate, checklist-type gate, masking, tick. */
import { db } from "../db";
import { audit, logEvent } from "./events";
import { docsOf, getSession, profileOf, trackPlan } from "./state";
import { DOCS, creditCard, kbFromJson, maskFields, type Card, type DocsState, type Lang, type OcrResult } from "@saathi/shared";
import { recomputeRiskSnapshot } from "../services/financialSnapshots";

export const CHECKLIST_TYPES = ["kyc", "udyam", "bank", "itr", "gstc", "gstr1", "gstr3b", "financial_statement", "cashflow"];
export const LEGIBLE_MIN = 0.6;

export interface DocOutcome {
  document_id: string;
  status: "recognised" | "unclear" | "rejected" | "needs_type";
  type: string;
  legible: boolean;
  confidence: number;
  name: string | null;
  period: string | null;
  last4: string | null;
  method: string;
  cards: Card[];
  docs: DocsState;
}

/** Apply a reading (OCR, vision or manual tag) to a stored document. */
export async function applyReading(docId: string, r: OcrResult, method: string, lang: Lang, t0: number): Promise<DocOutcome> {
  const doc = await db.document.findUniqueOrThrow({ where: { id: docId } });
  const sessionId = doc.sessionId;
  const masked = maskFields({ ...(r.fields ?? {}), name: r.name, period: r.period, last4: r.last4 });
  let card: Card;
  let status: DocOutcome["status"];
  let label: string;

  if (!r.legible || r.confidence < LEGIBLE_MIN) {
    status = "unclear";
    label = `Unclear image (confidence ${r.confidence.toFixed(2)} < ${LEGIBLE_MIN}) → ask to retake`;
    card = {
      type: "doc_result",
      ok: false,
      text: { en: "The photo isn’t clear enough. Please retake it in good light with the whole page visible.", hi: "फ़ोटो साफ़ नहीं है। कृपया अच्छी रोशनी में, पूरा पन्ना दिखाते हुए दोबारा लें।" },
      details: [],
    };
  } else if (!CHECKLIST_TYPES.includes(r.type)) {
    status = "rejected";
    label = "Not a checklist document → polite decline";
    card = {
      type: "doc_result",
      ok: false,
      text: {
        en: "This doesn’t look like a checklist document. Please send KYC, Udyam, a bank statement, an ITR or a GST certificate.",
        hi: "यह दस्तावेज़ आपकी ऋण-तत्परता सूची का हिस्सा नहीं लगता। कृपया केवाईसी, उद्यम, बैंक स्टेटमेंट, आयकर रिटर्न या जीएसटी प्रमाणपत्र भेजें।",
      },
      details: [],
    };
  } else {
    status = "recognised";
    label = "Recognised: " + DOCS[r.type].en;
    const hi = lang === "hi";
    const details = [
      masked.name ? (hi ? "नाम: " : "Name: ") + masked.name : null,
      masked.period ? (hi ? "अवधि: " : "Period: ") + masked.period : null,
      masked.last4 ? (hi ? "नंबर: " : "Number: ") + "XXXX-" + masked.last4 : null,
    ].filter(Boolean) as string[];
    card = {
      type: "doc_result",
      ok: true,
      text: { en: `Recognised: ${DOCS[r.type].en}. Added to your checklist.`, hi: `पहचाना गया: ${DOCS[r.type].hi}। आपकी चेकलिस्ट में जोड़ दिया गया।` },
      details,
    };
  }

  await trackPlan(sessionId, lang, () =>
    db.document.update({ where: { id: doc.id }, data: { typ: r.type, status, method, confidence: r.confidence, maskedFields: JSON.stringify(masked) } }),
  );
  const latencyMs = Date.now() - t0;
  const eventBase = { sessionId, lang, channel: "upload", confidence: r.confidence, provider: method, latencyMs, docType: r.type, kbIds: ["docs"] };
  if (status === "recognised") await logEvent({ ...eventBase, type: "document_recognised", decision: "rules", intent: "document_help" });
  else await logEvent({ ...eventBase, type: "guardrail_block", decision: status === "unclear" ? "low_confidence" : "out_of_scope", intent: "document_help" });
  await audit([
    { sessionId, action: "document", step: "file_check", result: `${doc.mime}, ${Math.round(doc.sizeBytes / 1024)} KB, AES-256-GCM at rest, expires ${doc.expiresAt.toISOString()}` },
    { sessionId, action: "document", step: "reader", result: `${method}: type=${r.type} legible=${r.legible} confidence=${r.confidence.toFixed(2)}`, ok: r.legible },
    { sessionId, action: "document", step: "masking", result: masked.last4 ? `ID masked server-side → XXXX-${masked.last4}; full number never stored` : "No ID number stored" },
    { sessionId, action: "document", step: "policy", result: label, ok: status === "recognised" },
  ]);

  await recomputeRiskSnapshot(sessionId).catch(() => null);
  const s = await getSession(sessionId);
  const profile = profileOf(s);
  const docs = await docsOf(sessionId, profile);
  const cards: Card[] = [card];
  if (status === "recognised") cards.push(creditCard(profile, kbFromJson()));
  return {
    document_id: doc.id,
    status,
    type: r.type,
    legible: r.legible,
    confidence: r.confidence,
    name: masked.name ?? null,
    period: masked.period ?? null,
    last4: masked.last4 ?? null,
    method,
    cards,
    docs,
  };
}
