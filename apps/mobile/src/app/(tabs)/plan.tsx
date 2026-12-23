import React, { useCallback } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { T as UI, planProgress, tx, type PlanItem } from "@saathi/shared";
import { Header } from "@/components/Header";
import { OfflineBanner, ProgressRing, toast } from "@/components/misc";
import { openUpload } from "@/components/UploadSheet";
import { Btn, Card, Icon, Txt, type IconName } from "@/components/ui";
import { C } from "@/lib/copy";
import { askInChat, downloadPack, openCashflowForm, planNow } from "@/lib/chat";
import { track } from "@/lib/api";
import { sendReminder } from "@/lib/notify";
import { questionFor, type Journey } from "@/lib/questions";
import { get, set, useLang, useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { success, tap } from "@/lib/haptics";
export { ErrorBoundary } from "../_layout";

const FLAG: Record<string, string> = { gem_onboarding: "gem", udyam_register: "udyam_register", fssai: "fssai", account: "account", dic: "dic", pmegp: "pmegp" };

function act(it: PlanItem) {
  const s = get();
  const a = it.action;
  if (a.startsWith("chat:")) {
    askInChat(questionFor(a.slice(5) as Journey, s.lang, s.profile));
    router.navigate("/chat");
  } else if (a.startsWith("upload:")) {
    set({ expectDoc: a.slice(7) as "bank" | "itr" });
    openUpload();
  } else if (a === "template:cashflow") {
    openCashflowForm();
    router.navigate("/chat");
  } else if (a === "pack") {
    router.navigate("/chat");
    downloadPack();
  } else if (a === "case") router.navigate("/chat");
}

function markDone(it: PlanItem) {
  const f = FLAG[it.key];
  if (!f) return;
  success();
  set((x) => ({ flags: { ...x.flags, [f]: true } }));
  track("step_completed", it.key);
}

export default function Plan() {
  const th = useTheme();
  const lang = useLang();
  useStore((s) => [s.flags, s.docs, s.caseId, s.caseStatus, s.profile]);
  const items = planNow();
  const prog = planProgress(items);

  useFocusEffect(
    useCallback(() => {
      track("plan_viewed");
    }, []),
  );

  const remind = async () => {
    const missingDocs = items.some((i) => i.action.startsWith("upload:") && i.status !== "done");
    const body = missingDocs ? tx(C.reminderUploadDocs, lang) : prog.next ? tx(prog.next.title, lang) : tx(C.allDone, lang);
    const ok = await sendReminder(body, lang, 3);
    if (ok) track("reminder_sent", prog.next?.key);
    else toast(lang === "hi" ? "सूचना की अनुमति बंद है" : "Notifications are turned off");
  };

  const icon = (st: PlanItem["status"]): [IconName, string, string] => (st === "done" ? ["checkmark", th.green, th.greenSoft] : st === "progress" ? ["time-outline", th.amber, th.amberSoft] : st === "next" ? ["arrow-forward", th.blue, th.blueSoft] : ["ellipse-outline", th.ink3, th.surface2]);

  return (
    <View style={{ flex: 1, backgroundColor: th.bg }}>
      <Header />
      <OfflineBanner />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 32 }}>
        <Card style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          <ProgressRing done={prog.done} total={prog.total} size={72} />
          <View style={{ flex: 1 }}>
            <Txt w={700} size={26}>
              {tx(UI.myplan, lang)}
            </Txt>
            <Txt size={12.5} color={th.ink3}>
              {prog.next ? `${tx(C.next, lang)}: ${tx(prog.next.title, lang)}` : tx(C.allDone, lang)}
            </Txt>
          </View>
        </Card>
        <Card style={{ paddingVertical: 4 }}>
          {items.map((it, i) => {
            const [g, fg, bg] = icon(it.status);
            const tappable = it.action !== "none" && it.action !== "manual" && it.status !== "done";
            return (
              <Pressable
                key={it.key}
                disabled={!tappable}
                onPress={() => {
                  tap();
                  act(it);
                }}
                accessibilityRole={tappable ? "button" : undefined}
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11, borderTopWidth: i ? 1 : 0, borderTopColor: th.line, opacity: pressed ? 0.7 : 1 })}
              >
                <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
                  <Icon name={g} size={17} color={fg} />
                </View>
                <View style={{ flex: 1 }}>
                  <Txt w={it.status === "next" ? 700 : 500} size={14} color={it.status === "done" ? th.ink3 : th.ink}>
                    {tx(it.title, lang)}
                  </Txt>
                  <Txt size={11.5} color={fg}>
                    {it.status === "done" ? tx(C.done, lang) : it.status === "progress" ? tx(C.inProgress, lang) : it.status === "next" ? tx(C.next, lang) : ""}
                  </Txt>
                </View>
                {FLAG[it.key] && it.status !== "done" && (it.action === "manual" || it.status === "progress") ? (
                  <Btn kind="ghost" small label={tx(C.markDone, lang)} onPress={() => markDone(it)} />
                ) : tappable ? (
                  <Txt size={18} color={th.ink3}>›</Txt>
                ) : null}
              </Pressable>
            );
          })}
        </Card>
        <Btn kind="ghost" icon="notifications-outline" label={tx(C.sendReminder, lang)} onPress={remind} />
      </ScrollView>
    </View>
  );
}
