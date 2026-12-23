import kbJson from "../data/kb.json";
import type { KbItem, KbMap } from "./types";

/** The approved content set straight from data/kb.json: the only source Saathi may answer from. */
export function kbFromJson(): KbMap {
  const out: KbMap = {};
  for (const k of kbJson as KbItem[]) out[k.id] = k;
  return out;
}

export const KB_LIST = kbJson as KbItem[];

/** "v1.3", or "v1.3–v1.4" when items differ. */
export function contentSetVersion(kb: KbMap): string {
  const vs = Array.from(new Set(Object.values(kb).map((k) => k.version))).sort();
  return vs.length <= 1 ? vs[0] || "v1.3" : `${vs[0]}–${vs[vs.length - 1]}`;
}
