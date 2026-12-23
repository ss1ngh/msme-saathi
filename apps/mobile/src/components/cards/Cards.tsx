/** Every card the pipeline can return, rendered from structured JSON (no free text for rules intents). */
import React, { memo, useState } from "react";
import { TextInput, View } from "react-native";
import { DOCS, docKeys, lakh, tx, type Card, type DocKey } from "@saathi/shared";
import { Bar, BiTxt, Btn, EnSub, Note, Pill, SourceChip, Txt, s } from "../ui";
export { EnSub as Sub } from "../ui";
import { toast } from "../misc";
import { C } from "@/lib/copy";
import { Ionicons } from "@expo/vector-icons";
import { downloadPack, openCase, openCashflowForm, rate, submitCashflow, tagDocument } from "@/lib/chat";
import { get, set, updateMsg, useLang, useStore, type Msg } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { useUpload } from "../UploadSheet";

const Num = ({ n }: { n: number }) => {
  const th = useTheme();
  return (
    <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: th.navy, alignItems: "center", justifyContent: "center", marginTop: 1 }}>
      <Txt w={700} size={11.5} color={th.onNavy} style={{ lineHeight: 15 }}>
        {n}
      </Txt>
    </View>
  );
};

const Status = ({ ok }: { ok: boolean }) => {
  const th = useTheme();
  return (
    <View style={{ width: 26, height: 26, borderRadius: 8, backgroundColor: ok ? th.greenSoft : th.amberSoft, alignItems: "center", justifyContent: "center", marginTop: 1 }}>
      <Ionicons name={ok ? "checkmark" : "alert"} size={16} color={ok ? th.green : th.amber} />
    </View>
  );
};

/** One bold headline line at the top of an answer card (e.g. "3 of 5 documents ready"). */
const Headline = ({ hi, en }: { hi: string; en: string }) => {
  const lang = useLang();
  return (
    <Txt w={600} size={19} style={{ marginBottom: 6 }} accessibilityRole="header">
      {lang === "hi" ? hi : en}
    </Txt>
  );
};

const Divider = () => {
  const th = useTheme();
  return <View style={{ height: 1, backgroundColor: th.line, opacity: 0.8 }} />;
};

function Compliance({ c }: { c: Extract<Card, { type: "compliance" }> }) {
  const th = useTheme();
  const lang = useLang();
  return (
    <View>
      <Headline hi={`${c.items.length} चीज़ें जो आप पर लागू हैं`} en={`${c.items.length} things that apply to you`} />
      <BiTxt b={c.intro} size={12.5} color={th.ink2} style={{ marginBottom: 4 }} />
      {c.items.map((it, i) => (
        <View key={i}>
          {i ? <Divider /> : null}
          <View style={s.item}>
            <Num n={i + 1} />
            <View style={{ flex: 1 }}>
              <BiTxt b={it.title} w={600} size={14} />
              <BiTxt b={it.why} size={12.5} color={th.ink2} />
              <SourceChip src={it.src} />
            </View>
          </View>
        </View>
      ))}
      <Note>{tx(c.note, lang)}</Note>
    </View>
  );
}

function Credit({ c }: { c: Extract<Card, { type: "credit" }> }) {
  const th = useTheme();
  const lang = useLang();
  const docs = useStore((x) => x.docs);
  const profile = useStore((x) => x.profile);
  const keys = profile ? docKeys(profile) : c.docs.map((d) => d.key);
  const list = c.docs.filter((d) => keys.includes(d.key));
  const done = list.filter((d) => docs[d.key]).length;
  const upload = useUpload();
  const [packing, setPacking] = useState(false);
  return (
    <View>
      <Headline hi={`${list.length} में से ${done} दस्तावेज़ तैयार`} en={`${done} of ${list.length} documents ready`} />
      <BiTxt b={C.creditTitle} w={600} size={14} color={th.ink2} />
      <Txt size={12.5} color={th.ink3}>
        {tx(C.forWc, lang).replace("{g}", lakh(c.goal, lang))}
      </Txt>
      <View style={[s.row, { marginVertical: 8 }]}>
        <Bar value={list.length ? done / list.length : 0} />
        <Txt w={700} size={13} color={th.green}>
          {done} / {list.length} {tx(C.ready, lang)}
        </Txt>
      </View>
      {list.map((d, i) => {
        const ok = !!docs[d.key];
        return (
          <View key={d.key}>
            {i ? <Divider /> : null}
            <View style={[s.item, { alignItems: "flex-start" }]}>
              <Status ok={ok} />
              <View style={{ flex: 1, gap: 6 }}>
                <BiTxt b={d.label} size={14} />
                {!ok ? (
                  d.key === "cashflow" ? (
                    <Btn kind="ghost" small label={tx(C.useTemplate, lang)} onPress={openCashflowForm} style={{ alignSelf: "flex-start" }} />
                  ) : (
                    <Btn
                      kind="ghost"
                      small
                      icon="cloud-upload-outline"
                      label={tx(C.upload, lang)}
                      onPress={() => {
                        set({ expectDoc: d.key as DocKey });
                        upload.open();
                      }}
                      style={{ alignSelf: "flex-start" }}
                    />
                  )
                ) : null}
              </View>
            </View>
          </View>
        );
      })}
      <View style={{ backgroundColor: th.surface2, borderRadius: 12, padding: 10, marginTop: 8, borderWidth: 1, borderColor: th.line }}>
        <BiTxt b={C.schemesInfo} size={12} color={th.ink3} />
        <Txt size={13.5} style={{ marginTop: 4 }}>
          <Txt w={700} size={13.5}>
            {tx(C.mudra, lang)}
          </Txt>
          {tx(c.tier, lang)}
        </Txt>
        <SourceChip src={c.mudra} />
        <Txt size={13.5} style={{ marginTop: 6 }}>
          <Txt w={700} size={13.5}>
            {tx(C.cgtmse, lang)}
          </Txt>
          {tx(c.cgtmse.text, lang)}
        </Txt>
        <SourceChip src={c.cgtmse.src} />
      </View>
      <Btn
        icon="download-outline"
        label={tx(packing ? C.preparingPack : C.downloadPack, lang)}
        loading={packing}
        small
        style={{ marginTop: 10 }}
        onPress={async () => {
          setPacking(true);
          await downloadPack();
          setPacking(false);
        }}
      />
      <Note>{tx(C.neverScore, lang)}</Note>
    </View>
  );
}

function Market({ c }: { c: Extract<Card, { type: "market" }> }) {
  const th = useTheme();
  const lang = useLang();
  return (
    <View>
      <Headline hi={`बेचने के ${c.channels.length} रास्ते`} en={`${c.channels.length} ways to sell`} />
      <BiTxt b={C.marketTitle} w={600} size={14} color={th.ink2} />
      {c.channels.map((ch, i) => (
        <View key={i} style={{ borderWidth: 1, borderColor: th.line, borderRadius: 12, padding: 10, marginTop: 8 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
            <Txt w={700} size={14} style={{ flex: 1 }}>
              {tx(ch.title, lang)}
            </Txt>
            <Pill text={tx(ch.match ? C.match : C.check, lang)} tone={ch.match ? "ok" : "warn"} />
          </View>
          <EnSub b={ch.title} />
          <Txt size={12.5} color={th.ink2}>
            {tx(C.eligibility, lang)}
            {tx(ch.eligibility, lang)}
          </Txt>
          <SourceChip src={ch.src} />
        </View>
      ))}
      <Note>{tx(C.curated, lang)}</Note>
    </View>
  );
}

function Setup({ c }: { c: Extract<Card, { type: "setup" }> }) {
  const th = useTheme();
  const lang = useLang();
  return (
    <View>
      <Headline hi={`शुरू करने के ${c.steps.length} कदम`} en={`${c.steps.length} steps to start`} />
      <Txt size={12} color={th.ink3}>
        {tx(C.guidedPack, lang)}
      </Txt>
      <Txt w={700} size={15}>
        {tx(C.setupTitle, lang)}
        {tx(c.sector, lang)}
      </Txt>
      {c.steps.map((st, i) => (
        <View key={i}>
          {i ? <Divider /> : null}
          <View style={s.item}>
            <Num n={i + 1} />
            <View style={{ flex: 1 }}>
              <BiTxt b={st.title} w={600} size={14} />
              {st.src ? <SourceChip src={st.src} /> : null}
            </View>
          </View>
        </View>
      ))}
      <Note>{tx(C.setupNote, lang)}</Note>
    </View>
  );
}

function Gate({ c, msg }: { c: Extract<Card, { type: "gate" }>; msg: Msg }) {
  const th = useTheme();
  const lang = useLang();
  return (
    <View>
      {c.confidence != null ? (
        <View style={[s.row, { backgroundColor: th.amberSoft, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5, marginBottom: 8 }]} accessibilityLabel={`Confidence ${c.confidence.toFixed(2)}, below 0.70`}>
          <Txt size={12} w={600}>
            {tx(C.confidence, lang)} {c.confidence.toFixed(2)}
          </Txt>
          <Bar value={c.confidence} color={th.amber} />
          <Txt size={12} w={600}>
            {"< 0.70"}
          </Txt>
        </View>
      ) : null}
      <BiTxt b={c.text} size={14} />
      <View style={[s.row, { marginTop: 10 }]}>
        <Btn
          small
          label={tx(C.yesConnect, lang)}
          disabled={msg.resolved}
          style={{ flex: 1 }}
          onPress={() => {
            updateMsg(msg.id, { resolved: true });
            openCase(c.question, get().lastVoice ? "voice" : "tap");
          }}
        />
        <Btn
          small
          kind="ghost"
          label={tx(C.notNow, lang)}
          disabled={msg.resolved}
          style={{ flex: 1 }}
          onPress={() => {
            updateMsg(msg.id, { resolved: true });
            import("@/lib/store").then(({ addMsg }) => addMsg({ role: "bot", text: tx(C.okLater, lang) }));
          }}
        />
      </View>
    </View>
  );
}

function Referral({ c }: { c: Extract<Card, { type: "referral" }> }) {
  const th = useTheme();
  const lang = useLang();
  const row = (k: string, v: string) => (
    <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
      <Txt size={12.5} color={th.ink3} style={{ width: 92 }}>
        {k}
      </Txt>
      <Txt size={13} w={500} style={{ flex: 1 }}>
        {v}
      </Txt>
    </View>
  );
  return (
    <View>
      <Txt w={700} size={12} color={th.green}>
        {tx(C.referralCreated, lang)}
      </Txt>
      {row(tx(C.caseId, lang), c.caseId)}
      {row(tx(C.owner, lang), tx(c.owner, lang))}
      {row(tx(C.context, lang), tx(c.context, lang))}
      {row("SLA", tx(c.sla, lang))}
    </View>
  );
}

function DocResult({ c }: { c: Extract<Card, { type: "doc_result" }> }) {
  const th = useTheme();
  const lang = useLang();
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", gap: 6, alignItems: "flex-start" }}>
        <Ionicons name={c.ok ? "checkmark-circle-outline" : "warning-outline"} size={22} color={c.ok ? th.green : th.amber} />
        <Txt size={14} w={c.ok ? 600 : 400} color={c.ok ? th.green : th.ink} style={{ flex: 1 }}>
          {tx(c.text, lang)}
        </Txt>
      </View>
      <EnSub b={c.text} />
      {c.details.length ? (
        <Txt size={12.5} color={th.ink2}>
          {c.details.join(" · ")}
        </Txt>
      ) : null}
      {c.ok ? (
        <Txt size={12} color={th.ink3}>
          {tx(C.fullNumbers, lang)}
        </Txt>
      ) : null}
    </View>
  );
}

function DocPicker({ c, msg }: { c: Extract<Card, { type: "doc_picker" }>; msg: Msg }) {
  const lang = useLang();
  return (
    <View>
      <BiTxt b={C.whichDoc} size={14} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
        {(["kyc", "udyam", "bank", "itr", "gstc"] as DocKey[]).map((k) => (
          <Btn key={k} kind="chip" label={tx(DOCS[k], lang)} disabled={msg.resolved} onPress={() => tagDocument(msg.id, c.uploadId, k)} />
        ))}
      </View>
    </View>
  );
}

function Cashflow({ msg }: { msg: Msg }) {
  const th = useTheme();
  const lang = useLang();
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const input = { borderWidth: 1, borderColor: th.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: th.ink, fontSize: 15, marginTop: 8, backgroundColor: th.surface2 } as const;
  return (
    <View>
      <BiTxt b={C.cashTitle} w={700} size={15} />
      <TextInput editable={!msg.done} value={a} onChangeText={(v) => setA(v.replace(/[^0-9]/g, ""))} keyboardType="number-pad" placeholder={tx(C.sales, lang)} placeholderTextColor={th.ink3} style={input} accessibilityLabel={tx(C.sales, lang)} />
      <TextInput editable={!msg.done} value={b} onChangeText={(v) => setB(v.replace(/[^0-9]/g, ""))} keyboardType="number-pad" placeholder={tx(C.expenses, lang)} placeholderTextColor={th.ink3} style={input} accessibilityLabel={tx(C.expenses, lang)} />
      {a && b ? (
        <Txt size={13} color={th.ink2} style={{ marginTop: 6 }}>
          {tx(C.surplus, lang)}: ₹{(Number(a) - Number(b)).toLocaleString("en-IN")}
        </Txt>
      ) : null}
      <Btn
        small
        label={tx(C.save, lang)}
        disabled={msg.done}
        style={{ marginTop: 8 }}
        onPress={() => {
          if (!Number(a) || !Number(b)) return toast(tx(C.enterBoth, lang));
          submitCashflow(msg.id, Number(a), Number(b));
        }}
      />
    </View>
  );
}

export function Rating({ msg }: { msg: Msg }) {
  const th = useTheme();
  const lang = useLang();
  const r = msg.rating!;
  return (
    <View>
      <Txt size={14} w={600}>
        {r.value ? tx(C.rateThanks, lang) : tx(C.rateQ, lang)}
      </Txt>
      <View style={[s.row, { marginTop: 8, gap: 6 }]}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Btn
            key={n}
            kind={r.value === n ? "blue" : "ghost"}
            small
            disabled={!!r.value}
            accessibilityLabel={`${n} of 5`}
            onPress={() => rate(msg.id, r.journey, n)}
            style={{ flex: 1, paddingHorizontal: 0 }}
          >
            <Txt size={18} color={r.value === n ? th.onNavy : th.amber}>
              {r.value && n <= r.value ? "★" : "☆"}
            </Txt>
          </Btn>
        ))}
      </View>
    </View>
  );
}

export const CardView = memo(function CardView({ card, msg }: { card: Card; msg: Msg }) {
  switch (card.type) {
    case "compliance":
      return <Compliance c={card} />;
    case "credit":
      return <Credit c={card} />;
    case "market":
      return <Market c={card} />;
    case "setup":
      return <Setup c={card} />;
    case "gate":
      return <Gate c={card} msg={msg} />;
    case "referral":
      return <Referral c={card} />;
    case "doc_result":
      return <DocResult c={card} />;
    case "doc_picker":
      return <DocPicker c={card} msg={msg} />;
    case "cashflow_form":
      return <Cashflow msg={msg} />;
    case "text":
      return (
        <View>
          <PlainText text={tx(card.text, get().lang)} />
          <EnSub b={card.text} />
        </View>
      );
    case "grounded":
      return <PlainText text={card.text} />;
    default:
      return null;
  }
});

function PlainText({ text }: { text: string }) {
  return <Txt size={14.5}>{text}</Txt>;
}
