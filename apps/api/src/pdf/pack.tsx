/**
 * Credit-readiness pack, rendered server-side with @react-pdf/renderer.
 * Fonts: Noto Sans (Latin, ₹) with Noto Sans Devanagari as fallback, embedded so Hindi renders correctly.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { DOCS, OPT, T, docKeys, goalOf, inr, mudraTier, tx, type DocsState, type KbMap, type Lang, type Profile } from "@saathi/shared";

const F = path.join(path.dirname(fileURLToPath(import.meta.url)), "fonts");
let registered = false;
function registerFonts() {
  if (registered) return;
  Font.register({
    family: "NotoSans",
    fonts: [
      { src: path.join(F, "NotoSans-Regular.ttf") },
      { src: path.join(F, "NotoSans-Bold.ttf"), fontWeight: 700 },
    ],
  });
  Font.register({
    family: "NotoDeva",
    fonts: [
      { src: path.join(F, "NotoSansDevanagari-Regular.ttf") },
      { src: path.join(F, "NotoSansDevanagari-Bold.ttf"), fontWeight: 700 },
    ],
  });
  Font.registerHyphenationCallback((w) => [w]);
  registered = true;
}

const navy = "#0E1A3F";
const s = StyleSheet.create({
  page: { padding: 36, fontFamily: ["NotoSans", "NotoDeva"] as unknown as string, fontSize: 10, color: navy, lineHeight: 1.45 },
  brand: { fontSize: 9, color: "#4B5576" },
  h1: { fontSize: 18, fontWeight: 700, marginTop: 4, lineHeight: 1.6, marginBottom: 2 },
  meta: { fontSize: 8.5, color: "#8A92AD", marginTop: 2 },
  h2: { fontSize: 12, fontWeight: 700, marginTop: 16, marginBottom: 6, color: "#2F5BEA" },
  row: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#E3E6F2", paddingVertical: 4 },
  k: { width: 150, color: "#4B5576" },
  v: { flex: 1 },
  pill: { width: 62, fontWeight: 700 },
  ok: { color: "#16A34A" },
  no: { color: "#C27803" },
  src: { fontSize: 8, color: "#8A92AD", marginTop: 2 },
  box: { borderWidth: 1, borderColor: "#E3E6F2", borderRadius: 6, padding: 8, marginBottom: 6 },
  foot: { position: "absolute", bottom: 24, left: 36, right: 36, fontSize: 8.5, color: "#4B5576", borderTopWidth: 1, borderTopColor: "#E3E6F2", paddingTop: 6 },
  warn: { marginTop: 14, padding: 8, backgroundColor: "#FFF4DC", borderRadius: 6, fontSize: 9.5 },
});

export interface PackInput {
  profile: Profile;
  docs: DocsState;
  cash: { sales: number; expenses: number; surplus: number } | null;
  kb: KbMap;
  lang: Lang;
  caseId: string | null;
  sessionId: string;
  rulesVersion: string;
}

export function packFilename(p: Profile) {
  return `${(p.name || "MSME").replace(/[^A-Za-z0-9]/g, "")}_Credit_Readiness_Pack.pdf`;
}

export async function renderPack(inp: PackInput): Promise<Buffer> {
  registerFonts();
  const { profile: p, lang, kb } = inp;
  const hi = lang === "hi";
  const L = (en: string, hiS: string) => (hi ? hiS : en);
  const keys = docKeys(p);
  const done = keys.filter((k) => inp.docs[k]).length;
  const goal = goalOf(p);
  const date = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  const rows: [string, string][] = [
    [tx(T.f_stage, lang), tx(OPT.stage[p.stage], lang)],
    [tx(T.f_sector, lang), tx(OPT.sector[p.sector], lang)],
    [tx(T.f_district, lang), p.district],
    [tx(T.f_udyam, lang), tx(OPT.udyam[p.udyam], lang)],
    [tx(T.f_turn, lang), tx(OPT.turn[p.turn], lang)],
    [tx(T.f_goal, lang), tx(OPT.goal[p.goal], lang)],
  ];
  const scheme = (id: string) => (
    <View style={s.box} key={id}>
      <Text style={{ fontWeight: 700 }}>{kb[id].title[lang]}</Text>
      <Text>{kb[id].text[lang]}</Text>
      <Text style={s.src}>
        {L("Source", "स्रोत")}: {kb[id].source} | {kb[id].url} | {L("content", "सामग्री")} {kb[id].version} | {L("reviewed", "समीक्षा")} {kb[id].reviewed_on}
        {kb[id].needs_verification ? L(" | pending SIDBI verification", " | SIDBI सत्यापन बाकी") : ""}
      </Text>
    </View>
  );

  const doc = (
    <Document title={L("Credit-readiness pack", "ऋण तत्परता पैक")} author="MSME Saathi" creator="MSME Saathi (AIONOS)">
      <Page size="A4" style={s.page}>
        <Text style={s.brand}>MSME Saathi | {L("prototype", "प्रोटोटाइप")}</Text>
        <Text style={s.h1}>{L("Credit-readiness pack", "ऋण तत्परता पैक")}: {p.name}</Text>
        <Text style={s.meta}>
          {date} | {L("generated with consent", "सहमति से बनाया गया")} | {L("rules", "नियम")} {inp.rulesVersion} | {L("content", "सामग्री")} {kb.mudra.version} | {L("ref", "संदर्भ")} {inp.sessionId.slice(0, 8)}
          {inp.caseId ? ` | ${L("case", "केस")} ${inp.caseId}` : ""}
        </Text>

        <Text style={s.h2}>{L("Profile", "प्रोफ़ाइल")}</Text>
        {rows.map(([k, v]) => (
          <View style={s.row} key={k}>
            <Text style={s.k}>{k}</Text>
            <Text style={s.v}>{v}</Text>
          </View>
        ))}

        <Text style={s.h2}>
          {L("Documents", "दस्तावेज़")}: {done} / {keys.length} {L("ready", "तैयार")} {L(`(for ${inr(goal)} working capital)`, `(${inr(goal)} कार्यशील पूंजी के लिए)`)}
        </Text>
        {keys.map((k) => (
          <View style={s.row} key={k}>
            <Text style={[s.pill, inp.docs[k] ? s.ok : s.no]}>{inp.docs[k] ? L("Ready", "तैयार") : L("Missing", "बाकी")}</Text>
            <Text style={s.v}>
              {tx(DOCS[k], lang)}
              {k === "kyc" ? L(" (self-declared)", " (स्व-घोषित)") : ""}
            </Text>
          </View>
        ))}
        {inp.cash ? (
          <View style={[s.box, { marginTop: 8 }]}>
            <Text style={{ fontWeight: 700 }}>{L("Simple cash-flow (monthly)", "सरल नकदी-प्रवाह (मासिक)")}</Text>
            <Text>
              {L("Sales", "बिक्री")} {inr(inp.cash.sales)} | {L("Expenses", "खर्च")} {inr(inp.cash.expenses)} | {L("Surplus", "बचत")} {inr(inp.cash.surplus)}
            </Text>
          </View>
        ) : null}

        <Text style={s.h2}>{L("Relevant schemes (information only)", "संबंधित योजनाएँ (सिर्फ़ जानकारी)")}</Text>
        <Text style={{ marginBottom: 6 }}>
          {L("Mudra tier for your goal", "आपके लक्ष्य के लिए मुद्रा श्रेणी")}: {tx(mudraTier(goal), lang)}
        </Text>
        {scheme("mudra")}
        {scheme("cgtmse")}

        <Text style={s.warn}>
          {L(
            "This is not a credit score or loan decision. The lender decides. Saathi explains steps from SIDBI-approved content only.",
            "यह कोई क्रेडिट स्कोर या लोन फ़ैसला नहीं है। फ़ैसला बैंक करता है। साथी सिर्फ़ SIDBI-स्वीकृत जानकारी से कदम समझाता है।",
          )}
        </Text>
        <Text style={s.foot} fixed>
          {L(
            "This is not a credit score or loan decision. The lender decides. | Illustrative demo data | Data stays in India",
            "यह कोई क्रेडिट स्कोर या लोन फ़ैसला नहीं है। फ़ैसला बैंक करता है। | डेमो डेटा | डेटा भारत में रहता है",
          )}
        </Text>
      </Page>
    </Document>
  );
  return renderToBuffer(doc);
}
