import React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { router } from "expo-router";
import { T as UI, lakh, tx } from "@saathi/shared";
import { Header } from "@/components/Header";
import { OfflineBanner, ProgressRing } from "@/components/misc";
import { openUpload } from "@/components/UploadSheet";
import { Bar, Card, Icon, Txt, type IconName } from "@/components/ui";
import { C } from "@/lib/copy";
import { askInChat, planNow } from "@/lib/chat";
import { questionFor, type Journey } from "@/lib/questions";
import { get, useLang, useStore } from "@/lib/store";
import { R, useTheme } from "@/lib/theme";
import { tap } from "@/lib/haptics";
import { planProgress } from "@saathi/shared";
export { ErrorBoundary } from "../_layout";

function go(j: Journey) {
  const s = get();
  askInChat(questionFor(j, s.lang, s.profile));
  router.navigate("/chat");
}

const DESC = {
  compliance: { hi: "जीएसटी, उद्यम, आयकर — क्या लागू है", en: "GST, Udyam, tax — what applies to you" },
  credit: { hi: "लोन के लिए दस्तावेज़ और तैयारी", en: "Documents and readiness for a loan" },
  market: { hi: "GeM, ONDC और नए खरीदार", en: "GeM, ONDC and new buyers" },
  setup: { hi: "नया काम शुरू करने के कदम", en: "Steps to start a new business" },
  counsellor: { hi: "SIDBI सलाहकार से बात करें", en: "Talk to a SIDBI counsellor" },
  upload: { hi: "फ़ोटो या PDF — JPEG · PNG · PDF", en: "Photo or PDF — JPEG · PNG · PDF" },
};

function Tile({ icon, title, sub, onPress }: { icon: IconName; title: string; sub: string; onPress: () => void }) {
  const th = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={() => {
        tap();
        onPress();
      }}
      android_ripple={{ color: "rgba(15,118,110,0.12)" }}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 64, backgroundColor: th.surface, borderWidth: 1, borderColor: th.line, borderRadius: R, paddingVertical: 12, paddingHorizontal: 14, opacity: pressed ? 0.8 : 1 })}
    >
      <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: th.blueSoft, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} size={24} color={th.blue} />
      </View>
      <View style={{ flex: 1 }}>
        <Txt w={600} size={16}>
          {title}
        </Txt>
        <Txt size={13} color={th.ink2} numberOfLines={2}>
          {sub}
        </Txt>
      </View>
      <Icon name="chevron-forward" size={20} color={th.ink3} />
    </Pressable>
  );
}

export default function Home() {
  const th = useTheme();
  const lang = useLang();
  const profile = useStore((s) => s.profile);
  useStore((s) => [s.flags, s.docs, s.caseStatus]);
  const aspiring = profile?.stage === "aspiring";
  const goal = Number(profile?.goal || 0);
  const name = profile?.name?.trim();
  const hello = name ? tx(UI.hello, lang).replace("{n}", name) : tx(UI.hello, lang).split(",")[0];
  const prog = planProgress(planNow());
  return (
    <View style={{ flex: 1, backgroundColor: th.bg }}>
      <Header />
      <OfflineBanner />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <Txt w={700} size={26}>
          {hello}
        </Txt>
        <Card style={{ gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
            <ProgressRing done={prog.done} total={prog.total} />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt w={600} size={13} color={th.ink2}>
                {lang === "hi" ? "आपका अगला कदम" : "Your next step"}
              </Txt>
              <Txt w={600} size={19}>
                {prog.next ? tx(prog.next.title, lang) : tx(aspiring ? UI.p_setup : UI.a_comp, lang)}
              </Txt>
              <Txt size={13} color={th.ink2}>
                {lang === "hi" ? `योजना: ${prog.total} में से ${prog.done} पूरे` : `Plan: ${prog.done} of ${prog.total} done`}
              </Txt>
            </View>
          </View>
          <Bar value={prog.total ? prog.done / prog.total : 0} color={th.blue} />
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                tap();
                go(aspiring ? "setup" : "compliance");
              }}
              style={({ pressed }) => ({ flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: th.blue, alignItems: "center", justifyContent: "center", paddingHorizontal: 12, opacity: pressed ? 0.85 : 1 })}
            >
              <Txt w={600} size={15} color="#FFFFFF" numberOfLines={1}>
                {tx(aspiring ? UI.p_setup : UI.a_comp, lang)}
              </Txt>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.navigate("/plan")}
              style={({ pressed }) => ({ minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: th.line, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, opacity: pressed ? 0.7 : 1 })}
            >
              <Txt w={600} size={15} color={th.blue}>
                {tx(UI.myplan, lang)}
              </Txt>
            </Pressable>
          </View>
          <Txt size={13} color={th.ink3}>
            {tx(aspiring ? C.recoSetupSub : C.recoCompSub, lang)}
          </Txt>
        </Card>
        {goal > 0 ? (
          <Pressable onPress={() => { tap(); go("credit"); }} accessibilityRole="button">
            <Card style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <Icon name="cash-outline" size={26} color={th.blue} />
              <View style={{ flex: 1 }}>
                <Txt w={600} size={16}>
                  {tx(C.credFor, lang).replace("{g}", lakh(goal, lang))}
                </Txt>
                <Txt size={13} color={th.ink2}>
                  {tx(UI.a_cred, lang)} · {tx(UI.agent, lang)}
                </Txt>
              </View>
              <Icon name="chevron-forward" size={20} color={th.ink3} />
            </Card>
          </Pressable>
        ) : null}
        <Txt size={13} color={th.ink2} w={600}>
          {tx(UI.first, lang)}
        </Txt>
        <View style={{ gap: 10 }}>
          <Tile icon="shield-checkmark-outline" title={tx(UI.a_comp, lang)} sub={tx(DESC.compliance, lang)} onPress={() => go("compliance")} />
          <Tile icon="wallet-outline" title={tx(UI.a_cred, lang)} sub={tx(DESC.credit, lang)} onPress={() => go("credit")} />
          <Tile icon="storefront-outline" title={tx(UI.a_mkt, lang)} sub={tx(DESC.market, lang)} onPress={() => go("market")} />
          <Tile icon="construct-outline" title={tx(UI.p_setup, lang)} sub={tx(DESC.setup, lang)} onPress={() => go("setup")} />
          <Tile icon="people-outline" title={tx(UI.p_ref, lang)} sub={tx(DESC.counsellor, lang)} onPress={() => go("counsellor")} />
          <Tile icon="attach-outline" title={tx(C.uploadTile, lang)} sub={tx(DESC.upload, lang)} onPress={openUpload} />
        </View>
        <Txt size={12} color={th.ink3} style={{ textAlign: "center" }}>
          {tx(C.noAi, lang)}
        </Txt>
      </ScrollView>
    </View>
  );
}
