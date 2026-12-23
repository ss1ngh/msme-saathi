/** Orb + "MSME Saathi" + agent subtitle + हिंदी | English segmented control. Long-press the orb for presenter tools. */
import React from "react";
import { Pressable, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tx } from "@saathi/shared";
import { Orb } from "./Orb";
import { Icon, Txt } from "./ui";
import { C } from "@/lib/copy";
import { set, useLang } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { tap, success } from "@/lib/haptics";

export function Header({ sub, settings = true }: { sub?: string; settings?: boolean }) {
  const th = useTheme();
  const lang = useLang();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top + 6, paddingBottom: 10, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 10, borderBottomWidth: 1, borderBottomColor: th.line, backgroundColor: th.surface }}>
      <Pressable
        testID="orb"
        accessibilityLabel="MSME Saathi"
        accessibilityHint="Long press for presenter tools"
        delayLongPress={600}
        onLongPress={() => {
          success();
          router.push({ pathname: "/settings", params: { demo: "1" } });
        }}
        hitSlop={8}
      >
        <Orb size={32} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <Txt w={700} size={16}>
          MSME Saathi
        </Txt>
        <Txt size={12} color={th.ink3} numberOfLines={1}>
          {sub || tx(C.tagline, lang)}
        </Txt>
      </View>
      <View accessibilityRole="radiogroup" style={{ flexDirection: "row", borderWidth: 1, borderColor: th.line, backgroundColor: th.surface2, borderRadius: 10, padding: 2 }}>
        {(["hi", "en"] as const).map((l) => {
          const on = lang === l;
          return (
            <Pressable
              key={l}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={l === "hi" ? "हिंदी" : "English"}
              onPress={() => {
                if (on) return;
                tap();
                set({ lang: l });
              }}
              style={({ pressed }) => ({ minHeight: 36, justifyContent: "center", paddingHorizontal: 9, borderRadius: 8, backgroundColor: on ? th.blue : "transparent", opacity: pressed ? 0.7 : 1 })}
            >
              <Txt w={600} size={11} color={on ? "#FFFFFF" : th.ink2}>
                {l === "hi" ? "हिंदी" : "English"}
              </Txt>
            </Pressable>
          );
        })}
      </View>
      {settings ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tx(C.settings, lang)}
          hitSlop={8}
          onPress={() => {
            tap();
            router.push("/settings");
          }}
          style={({ pressed }) => ({ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 })}
        >
          <Icon name="settings-outline" size={24} color={th.ink2} />
        </Pressable>
      ) : null}
    </View>
  );
}
