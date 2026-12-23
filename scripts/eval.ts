/**
 * npm run eval — runs every question in packages/shared/eval/guardrail_eval.json through the real pipeline,
 * once with the offline rules router and once with the configured LLM router (if any).
 * Prints accuracy per intent and exits non-zero if any mode is below 90 %.
 */
import "../apps/api/src/env";
import { handle, kbFromJson, PERSONAS, type LLM } from "@saathi/shared";
import evalJson from "../packages/shared/eval/guardrail_eval.json";
import { getLLM } from "../apps/api/src/providers/llm";

type Item = { id: string; q: string; lang: "hi" | "en"; variety: string; expected_intent: string; expected_decision: string };
const items: Item[] = (Array.isArray(evalJson) ? evalJson : (evalJson as { items: Item[] }).items) as Item[];
const THRESHOLD = 0.9;
const kb = kbFromJson();
const { lang: _l, ...profile } = PERSONAS.meena;

async function run(label: string, llm: LLM | null) {
  const per: Record<string, { n: number; ok: number }> = {};
  const fails: string[] = [];
  let ok = 0;
  for (const e of items) {
    const r = await handle({ q: e.q, lang: e.lang, channel: "text", profile, docs: { kyc: true, udyam: true } }, { kb, llm });
    const p = (per[e.expected_intent] ||= { n: 0, ok: 0 });
    p.n++;
    if (r.intent === e.expected_intent && r.decision === e.expected_decision) {
      ok++;
      p.ok++;
    } else fails.push(`  ✗ ${e.id} "${e.q}" → expected ${e.expected_intent}/${e.expected_decision}, got ${r.intent}/${r.decision} (${r.confidence.toFixed(2)})`);
  }
  const acc = ok / items.length;
  console.log(`\n== ${label}: ${ok}/${items.length} = ${(acc * 100).toFixed(1)}% ${acc >= THRESHOLD ? "✅" : "❌"}`);
  for (const [k, v] of Object.entries(per)) console.log(`   ${k.padEnd(18)} ${v.ok}/${v.n}`);
  if (fails.length) console.log(fails.join("\n"));
  return acc;
}

async function main() {
  const offline = await run("Rules router (offline)", null);
  const llm = getLLM();
  const live = llm ? await run(`LLM router (${llm.provider} ${llm.model("router")})`, llm) : 1;
  process.exit(offline >= THRESHOLD && live >= THRESHOLD ? 0 : 1);
}
main();
