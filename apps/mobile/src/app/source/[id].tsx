import React from "react";
import { Linking, ScrollView, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { kbFromJson, tx } from "@saathi/shared";
import { Btn, Card, Icon, Pill, Txt } from "@/components/ui";
import { C } from "@/lib/copy";
import { useLang } from "@/lib/store";
import { useTheme } from "@/lib/theme";
export { ErrorBoundary } from "../_layout";

const KB = kbFromJson();

export default function Source() {
  const th = useTheme();
  const lang = useLang();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const k = KB[String(id)];
  const close = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return (
    <ScrollView style={{ flex: 1, backgroundColor: th.bg }} contentContainerStyle={{ padding: 18, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 24, gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="document-text-outline" size={20} color={th.ink3} />
        <Txt w={700} size={13} color={th.ink3} style={{ flex: 1 }}>
          {tx(C.sourceTitle, lang).toUpperCase()}
        </Txt>
        <Btn kind="plain" small icon="close" accessibilityLabel="Close" onPress={close} />
      </View>
      {!k ? (
        <Txt>{tx(C.error, lang)}</Txt>
      ) : (
        <>
          <Txt w={700} size={20}>
            {tx(k.title, lang)}
          </Txt>
          {k.needs_verification ? <Pill tone="warn" text={tx(C.pendingVerification, lang)} /> : null}
          <Card style={{ gap: 6 }}>
            <Txt w={600} size={12.5} color={th.ink3}>
              {tx(C.approvedText, lang)}
            </Txt>
            <Txt size={15}>{tx(k.text, lang)}</Txt>
          </Card>
          <Card style={{ gap: 8 }}>
            {(
              [
                [C.source, k.source],
                [C.contentVersion, k.version],
                [C.reviewedOn, k.reviewed_on],
              ] as const
            ).map(([l, v]) => (
              <View key={l.en} style={{ flexDirection: "row", gap: 10 }}>
                <Txt size={13} color={th.ink3} style={{ width: 120 }}>
                  {tx(l, lang)}
                </Txt>
                <Txt size={13} w={600} style={{ flex: 1 }}>
                  {v}
                </Txt>
              </View>
            ))}
          </Card>
          <Btn label={tx(C.openOfficial, lang) + " ↗"} onPress={() => Linking.openURL(k.url).catch(() => {})} />
        </>
      )}
    </ScrollView>
  );
}
