/**
 * Masking of identity and account numbers. Runs server-side before anything is saved or returned.
 * Full Aadhaar, PAN or account numbers are never stored or displayed: only XXXX-1234.
 */

const AADHAAR = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const PAN = /\b[A-Z]{5}\d{4}[A-Z]\b/gi;
const LONG_DIGITS = /\b\d{9,18}\b/g; // bank account numbers
const UDYAM = /\bUDYAM-[A-Z]{2}-\d{2}-\d{7}\b/gi;

function last4(s: string): string {
  return s.replace(/[\s-]/g, "").slice(-4);
}

export function maskValue(s: string): string {
  const l = last4(s);
  return l ? "XXXX-" + l : "";
}

export function maskText(text: string): string {
  return String(text ?? "")
    .replace(/[०-९]/g, (d) => String("०१२३४५६७८९".indexOf(d)))
    .replace(UDYAM, (m) => "UDYAM-XX-XX-XXX" + m.slice(-4))
    .replace(AADHAAR, (m) => maskValue(m))
    .replace(PAN, (m) => maskValue(m))
    .replace(LONG_DIGITS, (m) => maskValue(m));
}

/** Mask every string value in a flat record. `last4` fields are normalised to the last 4 characters only. */
export function maskFields(rec: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (v == null || v === "") continue;
    const s = String(v).slice(0, 120);
    out[k] = k === "last4" ? last4(s).replace(/[^A-Za-z0-9]/g, "").slice(-4) : maskText(s);
  }
  return out;
}
