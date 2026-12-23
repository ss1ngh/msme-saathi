import compliance from "../rules/compliance.json";
import credit from "../rules/credit.json";
import market from "../rules/market.json";
import setup from "../rules/setup.json";
import { DOCS, OPT, lakh } from "./i18n";
import type { Bi, Card, DocKey, DocsState, KbMap, Profile, SourceRef } from "./types";

export const RULES_VERSION = compliance.version;

type When = Record<string, string | string[]>;
type Ctx = Record<string, string>;

export function ctxOf(p: Profile): Ctx {
  const groups = compliance.sectorGroups as Record<string, string[]>;
  const sectorGroup = Object.keys(groups).find((g) => groups[g].includes(p.sector)) || "goods";
  return { ...(p as unknown as Ctx), sectorGroup };
}

/** Every key in `when` must match; an array means "any of these". Empty `when` always matches. */
export function matchWhen(when: When | undefined, ctx: Ctx): boolean {
  if (!when) return true;
  return Object.entries(when).every(([k, v]) => (Array.isArray(v) ? v.includes(ctx[k]) : ctx[k] === v));
}

export function srcRef(kb: KbMap, id: string): SourceRef {
  const e = kb[id];
  if (!e) throw new Error("Unknown KB id in rules: " + id);
  return {
    id,
    source: e.source,
    url: e.url,
    version: e.version,
    verifiedOn: e.reviewed_on,
    title: e.title,
    needsVerification: e.needs_verification,
  };
}

export function complianceCard(p: Profile, kb: KbMap): Card {
  const ctx = ctxOf(p);
  const items = (compliance.items as Array<{ id: string; kb: string; priority: number; when: When; title: Bi; why: Bi }>)
    .filter((it) => matchWhen(it.when, ctx))
    .sort((a, b) => a.priority - b.priority)
    .map((it) => ({ title: it.title, why: it.why, src: srcRef(kb, it.kb) }));
  const sec = OPT.sector[p.sector] || { en: p.sector, hi: p.sector };
  const ud = OPT.udyam[p.udyam] || { en: p.udyam, hi: p.udyam };
  return {
    type: "compliance",
    intro: {
      en: `Prioritised for your profile (${sec.en} · ${p.district} · Udyam ${ud.en}):`,
      hi: `आपकी प्रोफ़ाइल (${sec.hi} · ${p.district} · उद्यम ${ud.hi}) के आधार पर प्राथमिकता सूची:`,
    },
    items,
    note: {
      en: "Saathi explains the steps. It does not file returns. Rules " + compliance.version,
      hi: "साथी कदम समझाता है, रिटर्न फ़ाइल नहीं करता। नियम " + compliance.version,
    },
    rulesVersion: compliance.version,
  };
}

export function docKeys(p: Profile): DocKey[] {
  const ctx = ctxOf(p);
  return (credit.documents as Array<{ key: DocKey; when: When }>).filter((d) => matchWhen(d.when, ctx)).map((d) => d.key);
}

/** Readiness from the profile plus documents recognised on the server. */
export function docsState(p: Profile, recognised: Iterable<string>): DocsState {
  const ctx = ctxOf(p);
  const have = new Set(recognised);
  const out: DocsState = {};
  for (const d of credit.documents as Array<{ key: DocKey; when: When; selfDeclared?: boolean; readyWhen?: When }>) {
    if (!matchWhen(d.when, ctx)) continue;
    out[d.key] = have.has(d.key) || !!d.selfDeclared || (d.readyWhen ? matchWhen(d.readyWhen, ctx) : false);
  }
  return out;
}

export function goalOf(p: Profile): number {
  return +p.goal > 0 ? +p.goal : credit.defaultGoal;
}

export function mudraTier(goal: number): Bi {
  const t = credit.mudraTiers.find((x) => goal <= x.max);
  return t ? t.label : credit.aboveMudra;
}

export function creditCard(p: Profile, kb: KbMap): Card {
  const ctx = ctxOf(p);
  const goal = goalOf(p);
  const docs = (credit.documents as Array<{ key: DocKey; when: When; selfDeclared?: boolean; template?: boolean }>)
    .filter((d) => matchWhen(d.when, ctx))
    .map((d) => ({ key: d.key, label: DOCS[d.key], selfDeclared: d.selfDeclared, template: d.template }));
  return {
    type: "credit",
    goal,
    docs,
    tier: mudraTier(goal),
    mudra: srcRef(kb, "mudra"),
    cgtmse: { text: credit.cgtmse.text, src: srcRef(kb, credit.cgtmse.kb) },
    rulesVersion: credit.version,
  };
}

export function marketCard(p: Profile, kb: KbMap, docs: DocsState): Card {
  const ctx = ctxOf(p);
  type Ch = { kb: string; when: When; match: { doc?: DocKey; profile?: When }; eligibility: Bi };
  const channels = (market.channels as Ch[])
    .filter((c) => matchWhen(c.when, ctx))
    .map((c) => ({
      title: kb[c.kb].title,
      eligibility: c.eligibility,
      match: c.match.doc ? !!docs[c.match.doc] : matchWhen(c.match.profile, ctx),
      src: srcRef(kb, c.kb),
    }));
  return { type: "market", channels, rulesVersion: market.version };
}

export function setupCard(p: Profile, kb: KbMap): Card {
  const ctx = ctxOf(p);
  const steps = (setup.steps as Array<{ kb: string | null; when: When; title: Bi }>)
    .filter((s) => matchWhen(s.when, ctx))
    .map((s) => ({ title: s.title, src: s.kb ? srcRef(kb, s.kb) : null }));
  return { type: "setup", sector: OPT.sector[p.sector] || { en: p.sector, hi: p.sector }, steps, rulesVersion: setup.version };
}

export function creditSpoken(p: Profile, docs: DocsState, hi: boolean): string {
  const keys = docKeys(p);
  const done = keys.filter((k) => docs[k]).length;
  return hi
    ? `आपकी ऋण-तत्परता सूची तैयार है। ${keys.length} में से ${done} दस्तावेज़ तैयार हैं।`
    : `Your credit-readiness checklist is ready. ${done} of ${keys.length} documents are ready.`;
}

export function goalLabel(p: Profile, hi: boolean) {
  return lakh(goalOf(p), hi ? "hi" : "en");
}
