/** Referral router (D13): picks a vetted counsellor from the directory by district, sector, language and partner channel. */
import dir from "../rules/referral_directory.json";
import type { Bi, Lang, Profile } from "./types";

export interface Counsellor {
  id: string;
  name: string;
  role: Bi;
  org: string;
  sla: Bi;
  slaDays: number;
}

type Entry = (typeof dir.entries)[number];

export function pickCounsellor(p: Profile, partner: string, lang: Lang): Counsellor {
  const town = (p.district || "").split(",")[0].trim().toLowerCase();
  const ok = (e: Entry) => e.partner_channels.includes(partner) || e.partner_channels.length === 0;
  const local = dir.entries.filter((e) => e.district.toLowerCase() === town && ok(e));
  const score = (e: Entry) => (e.sectors.includes(p.sector) || e.sectors.includes("*") ? 2 : 0) + (e.langs.includes(lang) ? 1 : 0);
  const best = [...local].sort((a, b) => score(b) - score(a))[0] || dir.entries.find((e) => e.district === "*")!;
  const days = best.sla_days || dir.default_sla.days;
  return {
    id: best.id,
    name: best.name,
    role: best.role,
    org: best.org,
    slaDays: days,
    sla: days === dir.default_sla.days ? dir.default_sla.label : { en: `${days} working days`, hi: `${days} कार्य दिवस` },
  };
}

export const DIRECTORY_VERSION = dir.version;
