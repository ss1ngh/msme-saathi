/** Step 7: every number in a generated answer must appear in the approved KB text or the user's question. */

const DEVANAGARI_DIGITS = "०१२३४५६७८९";

export function normaliseDigits(s: string): string {
  return String(s).replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
}

/** Extract numbers, ignoring thousands separators (Indian or Western). "₹50,000" → "50000", "2.5" stays "2.5". */
export function extractNumbers(s: string): string[] {
  const t = normaliseDigits(s).replace(/(\d),(?=\d)/g, "$1");
  return (t.match(/\d+(?:\.\d+)?/g) || []).map((n) => n.replace(/^0+(?=\d)/, ""));
}

export interface GroundingResult {
  ok: boolean;
  unsupported: string[];
  checked: number;
}

export function checkGrounding(answer: string, sources: string, question: string): GroundingResult {
  const allowed = new Set(extractNumbers(sources + " " + question));
  const nums = extractNumbers(answer);
  const unsupported = Array.from(new Set(nums.filter((n) => !allowed.has(n))));
  return { ok: unsupported.length === 0, unsupported, checked: nums.length };
}
