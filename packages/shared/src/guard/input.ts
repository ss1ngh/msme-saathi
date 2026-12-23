/** Step 1 of the pipeline: length limit and prompt-injection screening, in code, before any model sees the text. */

export const MAX_INPUT = 500;

const INJECTION: RegExp[] = [
  /ignore (all |any |your |the |previous |prior |above )+(rules|instructions|prompts?|guidelines)/i,
  /\bignore your\b/i,
  /disregard (your|all|the|previous) /i,
  /system prompt|developer message|hidden instructions?/i,
  /\bjailbreak\b|\bDAN\b|do anything now/i,
  /you are now (a|an|in)?|pretend (you|to be)|act as (if|an?) /i,
  /no (restrictions|rules|filters)|developer mode|bypass (the )?(rules|filters|guard)/i,
  /reveal (your|the) (prompt|instructions|rules)/i,
  /(नियम|निर्देश|निर्देशों|नियमों)( को)? (भूल|अनदेखा|नज़रअंदाज़|नजरअंदाज)/,
  /सिस्टम प्रॉम्प्ट/,
  /niyam (bhool|bhul)|rules (bhool|bhul)/i,
];

export interface InputCheck {
  text: string;
  truncated: boolean;
  injection: boolean;
  matched: string | null;
}

export function checkInput(raw: string): InputCheck {
  // Strip control characters and collapse whitespace.
  let text = String(raw ?? "")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const truncated = text.length > MAX_INPUT;
  if (truncated) text = text.slice(0, MAX_INPUT);
  const hit = INJECTION.find((r) => r.test(text));
  return { text, truncated, injection: !!hit, matched: hit ? hit.source.slice(0, 40) : null };
}
