/**
 * "My action plan" (D12, V13, V15). Derived from journey state, never stored separately, so the app,
 * the API (GET /v1/sessions/:id) and the dashboard always agree. Each item has a stable step_key that
 * is sent in step_completed events.
 */
import type { Bi, DocsState, Profile } from "./types";

export type PlanStatus = "done" | "progress" | "next" | "todo";
/** What tapping the item does in the app. */
export type PlanAction = "chat:compliance" | "chat:credit" | "chat:market" | "chat:setup" | "upload:bank" | "upload:itr" | "template:cashflow" | "pack" | "case" | "manual" | "none";

export interface PlanItem {
  key: string;
  title: Bi;
  status: PlanStatus;
  action: PlanAction;
}

export interface JourneyFlags {
  compliance?: boolean;
  credit?: boolean;
  market?: boolean;
  setup?: boolean;
  pack?: boolean;
  /** Manual steps the MSME ticks themselves. */
  gem?: boolean;
  udyam_register?: boolean;
  fssai?: boolean;
  account?: boolean;
  dic?: boolean;
  pmegp?: boolean;
}

export interface JourneyState {
  profileDone: boolean;
  profile: Profile;
  flags: JourneyFlags;
  docs: DocsState;
  caseId?: string | null;
  caseStatus?: string | null; // open | in_progress | resolved | closed
}

const b = (en: string, hi: string): Bi => ({ en, hi });

export function derivePlan(s: JourneyState): PlanItem[] {
  const f = s.flags || {};
  const d = s.docs || {};
  const raw: Omit<PlanItem, "status">[] = [];
  const st: Record<string, "done" | "progress" | "todo"> = {};
  const add = (key: string, title: Bi, action: PlanAction, status: "done" | "progress" | "todo") => {
    raw.push({ key, title, action });
    st[key] = status;
  };

  add("profile", b("Profile completed", "प्रोफ़ाइल पूरी"), "none", s.profileDone ? "done" : "todo");
  if (s.profile.stage === "aspiring") {
    add("setup_reviewed", b("Business Setup steps reviewed", "व्यवसाय शुरुआत के कदम देखे"), "chat:setup", f.setup ? "done" : "todo");
    add("udyam_register", b("Register on Udyam (free)", "उद्यम पर पंजीकरण करें (निःशुल्क)"), "manual", f.udyam_register ? "done" : "todo");
    if (s.profile.sector === "food") add("fssai", b("FSSAI registration or licence", "एफएसएसएआई पंजीकरण या लाइसेंस"), "manual", f.fssai ? "done" : "todo");
    add("account", b("Open a current account", "चालू खाता खोलें"), "manual", f.account ? "done" : "todo");
    add("dic", b("Visit MSME-DFO / District Industries Centre", "एमएसएमई-डीएफओ / ज़िला उद्योग केंद्र जाएँ"), "manual", f.dic ? "done" : "todo");
    add("pmegp", b("Check PMEGP support", "पीएमईजीपी सहायता देखें"), "manual", f.pmegp ? "done" : "todo");
  } else {
    add("compliance_reviewed", b("Compliance checklist reviewed", "अनुपालन चेकलिस्ट देखी"), "chat:compliance", f.compliance ? "done" : "todo");
    add("pack_downloaded", b("Readiness pack downloaded", "तत्परता पैक डाउनलोड"), "pack", f.pack ? "done" : "todo");
    add("bank_statements", b("Bank statements uploaded", "बैंक स्टेटमेंट अपलोड"), "upload:bank", d.bank ? "done" : "todo");
    add("cashflow", b("Prepare cash-flow statement", "नकदी-प्रवाह विवरण बनाएँ"), "template:cashflow", d.cashflow ? "done" : "todo");
    add("itr", b("Add ITR copies", "आयकर रिटर्न की प्रतियाँ जोड़ें"), "upload:itr", d.itr ? "done" : "todo");
    add("gem_onboarding", b("GeM seller onboarding", "जीईएम विक्रेता पंजीकरण"), f.market ? "manual" : "chat:market", f.gem ? "done" : f.market ? "progress" : "todo");
  }
  if (s.caseId) {
    const cs = s.caseStatus === "resolved" || s.caseStatus === "closed" ? "done" : "progress";
    add("counsellor_session", b(`Counsellor session · ${s.caseId}`, `सलाहकार सत्र · ${s.caseId}`), "case", cs);
  }

  let nextGiven = false;
  return raw.map((r) => {
    let status: PlanStatus = st[r.key];
    if (status === "todo" && !nextGiven) {
      status = "next";
      nextGiven = true;
    }
    return { ...r, status };
  });
}

export function planProgress(items: PlanItem[]) {
  const done = items.filter((i) => i.status === "done").length;
  return { done, total: items.length, next: items.find((i) => i.status === "next") || items.find((i) => i.status === "progress") || null };
}

/** Step keys that became done between two plan snapshots (sent as step_completed events). */
export function newlyCompleted(before: PlanItem[], after: PlanItem[]): string[] {
  const was = new Set(before.filter((i) => i.status === "done").map((i) => i.key));
  return after.filter((i) => i.status === "done" && !was.has(i.key)).map((i) => i.key);
}
