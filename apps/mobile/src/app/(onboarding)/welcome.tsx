/** Welcome: language first (S2), with the channel it was opened from (D1). */
import React from "react";
import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { T as UI, tx, type Lang } from "@saathi/shared";
import { Orb } from "@/components/Orb";
import { Btn, Card, Pill, Txt } from "@/components/ui";
import { C } from "@/lib/copy";
import { set, useLang, useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";

export { ErrorBoundary } from "../_layout";

export default function Welcome() {
  const th = useTheme();
  const lang = useLang();
  const source = useStore((s) => s.source);
  const partner = useStore((s) => s.partner);
  const insets = useSafeAreaInsets();
  const from = source === "sidbi" ? C.openedFromSidbi : source === "dia" ? C.openedFromDia : source === "qr" ? C.openedFromQr : null;
  const choose = (l: Lang) => set({ lang: l });
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 22, paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24, gap: 18 }}>
      <View style={{ alignItems: "center", gap: 10 }}>
        <Orb size={92} />
        <Txt w={700} size={24} style={{ textAlign: "center" }}>
          {tx(UI.welcome, lang)}
        </Txt>
        <Txt size={14} color={th.ink2}>
          {tx(C.tagline, lang)}
        </Txt>
        {from ? <Pill tone="info" text={`${tx(from, lang)} · ${tx(C.partner, lang)} ${partner}`} /> : null}
      </View>
      <Card style={{ gap: 12 }}>
        <Txt w={600} size={15}>
          {tx(UI.choose, lang)}
        </Txt>
        {(
          [
            ["hi", "हिन्दी", "Hindi"],
            ["en", "English", "अंग्रेज़ी"],
          ] as const
        ).map(([l, a, b]) => (
          <Btn key={l} kind={lang === l ? "blue" : "ghost"} onPress={() => choose(l)} accessibilityState={{ selected: lang === l }} accessibilityLabel={a}>
            <View style={{ flex: 1, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Txt w={700} size={17} color={lang === l ? th.onNavy : th.ink}>
                {a}
              </Txt>
              <Txt size={13} color={lang === l ? th.onNavy : th.ink3}>
                {lang === l ? "✓" : b}
              </Txt>
            </View>
          </Btn>
        ))}
      </Card>
      <View style={{ flex: 1 }} />
      <Btn label={tx(UI.cont, lang)} onPress={() => router.push("/consent")} />
      <Txt size={12} color={th.ink3} style={{ textAlign: "center" }}>
        {tx(C.noAi, lang)}
      </Txt>
    </ScrollView>
  );
}
