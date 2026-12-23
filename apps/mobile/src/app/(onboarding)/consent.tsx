/** Consent (D2): what, why, reminders in my language, data stays in India, withdraw any time. */
import React, { useState } from "react";
import { ScrollView, Switch, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { T as UI, tx } from "@saathi/shared";
import { Btn, Card, Icon, Txt } from "@/components/ui";
import { C } from "@/lib/copy";
import { enqueue } from "@/lib/api";
import { ensurePermission } from "@/lib/notify";
import { set, useLang } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { success } from "@/lib/haptics";

export { ErrorBoundary } from "../_layout";

export default function Consent() {
  const th = useTheme();
  const lang = useLang();
  const insets = useSafeAreaInsets();
  const [reminders, setReminders] = useState(true);
  const row = (h: string, b: string) => (
    <View style={{ gap: 2 }}>
      <Txt w={600} size={14}>
        {h}
      </Txt>
      <Txt size={13.5} color={th.ink2}>
        {b}
      </Txt>
    </View>
  );
  const agree = async () => {
    success();
    set({ consent: { at: new Date().toISOString(), reminders } });
    enqueue({ kind: "consent", lang, reminders });
    if (reminders) ensurePermission().catch(() => {});
    router.replace("/profile");
  };
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 20, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, gap: 14 }}>
      <Txt size={12.5} color={th.ink3}>
        {tx(C.stepOf, lang).replace("{a}", "1").replace("{b}", "2")}
      </Txt>
      <Txt w={700} size={22}>
        {tx(UI.consent, lang)}
      </Txt>
      <Card style={{ gap: 14 }}>
        {row(tx(UI.collect, lang), tx(UI.collectX, lang))}
        {row(tx(UI.why, lang), tx(UI.whyX, lang))}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Icon name="notifications-outline" size={22} />
          <Txt w={600} size={14} style={{ flex: 1 }}>
            {tx(C.remindersMyLang, lang)}
          </Txt>
          <Switch value={reminders} onValueChange={setReminders} accessibilityLabel={tx(C.remindersMyLang, lang)} trackColor={{ true: th.blue, false: th.line }} thumbColor="#fff" />
        </View>
        <Txt size={13} color={th.green} w={600}>
          🇮🇳 {tx(C.dataIndia, lang)}
        </Txt>
      </Card>
      <Txt size={12.5} color={th.ink3}>
        {tx(UI.withdraw, lang)}
      </Txt>
      <View style={{ flex: 1 }} />
      <Btn label={tx(UI.agree, lang)} onPress={agree} />
      <Btn kind="plain" label={tx(C.notNow, lang)} onPress={() => (router.canGoBack() ? router.back() : router.replace("/welcome"))} />
    </ScrollView>
  );
}
