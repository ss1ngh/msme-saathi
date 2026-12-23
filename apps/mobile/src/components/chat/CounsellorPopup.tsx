/** Floating counsellor chat shown while a counsellor session is active. Minimize to a pill; close ends it for both sides. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Pressable, ScrollView, TextInput, View } from "react-native";
import { usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tx } from "@saathi/shared";
import { Icon, Txt } from "../ui";
import { C } from "@/lib/copy";
import { closeCase, send, watchCase } from "@/lib/chat";
import { set, useLang, useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";

export function CounsellorPopup() {
  const th = useTheme();
  const lang = useLang();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const caseStatus = useStore((s) => s.caseStatus);
  const counsellor = useStore((s) => s.counsellor);
  const minimized = useStore((s) => s.counsellorMinimized);
  const messages = useStore((s) => s.messages);
  const [text, setText] = useState("");
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const active = caseStatus === "in_progress";

  useEffect(() => {
    if (active) watchCase();
  }, [active]);

  const latest = useMemo(
    () => messages.filter((m) => m.role === "user" || m.role === "counsellor" || m.role === "system").slice(-30),
    [messages],
  );

  useEffect(() => {
    if (active && !minimized) scrollRef.current?.scrollToEnd({ animated: true });
  }, [latest.length, active, minimized]);

  if (!active) return null;

  const bottom = insets.bottom + (pathname === "/chat" ? 150 : 78);

  if (minimized) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tx(C.reopenChat, lang)}
        onPress={() => set({ counsellorMinimized: false })}
        style={({ pressed }) => ({
          position: "absolute", right: 14, bottom, zIndex: 50, elevation: 10,
          flexDirection: "row", alignItems: "center", gap: 6, maxWidth: 230,
          backgroundColor: th.green, borderRadius: 999, paddingVertical: 10, paddingHorizontal: 14,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <Icon name="chatbubbles-outline" size={18} color="#FFFFFF" />
        <Txt w={600} size={12.5} color="#FFFFFF" numberOfLines={1} style={{ flexShrink: 1 }}>
          {tx(C.reopenChat, lang)}
        </Txt>
      </Pressable>
    );
  }

  const submit = () => {
    const q = text.trim();
    if (!q) return;
    setText("");
    send(q, "text");
  };

  return (
    <View
      style={{
        position: "absolute", left: 12, right: 12, bottom, zIndex: 50, elevation: 12,
        maxHeight: 360, backgroundColor: th.surface, borderRadius: 16, borderWidth: 1.5,
        borderColor: th.green, overflow: "hidden",
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: th.greenSoft, borderBottomWidth: 1, borderBottomColor: th.line }}>
        <Icon name="chatbubbles-outline" size={18} color={th.green} />
        <View style={{ flex: 1 }}>
          <Txt w={700} size={13} color={th.green} numberOfLines={1}>
            {tx(C.connectedCounsellor, lang)}
          </Txt>
          {counsellor ? (
            <Txt size={11} color={th.ink2} numberOfLines={1}>
              {counsellor}
            </Txt>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tx(C.minimize, lang)}
          onPress={() => set({ counsellorMinimized: true })}
          hitSlop={8}
          style={({ pressed }) => ({ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: th.surface, opacity: pressed ? 0.6 : 1 })}
        >
          <Icon name="remove" size={20} color={th.ink2} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tx(C.closeChat, lang)}
          onPress={() =>
            Alert.alert(tx(C.closeChat, lang), tx(C.closeChatQ, lang), [
              { text: tx(C.cancel, lang), style: "cancel" },
              { text: tx(C.closeChat, lang), style: "destructive", onPress: () => void closeCase() },
            ])
          }
          hitSlop={8}
          style={({ pressed }) => ({ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: th.surface, opacity: pressed ? 0.6 : 1 })}
        >
          <Icon name="close" size={20} color={th.red} />
        </Pressable>
      </View>

      <ScrollView ref={scrollRef} style={{ maxHeight: 210 }} contentContainerStyle={{ padding: 10, gap: 6 }} keyboardShouldPersistTaps="handled">
        {latest.map((m) => {
          if (m.role === "system") {
            if (!m.text || m.text.startsWith("__")) return null;
            return (
              <Txt key={m.id} size={11} color={th.ink3} style={{ textAlign: "center" }}>
                {m.text}
              </Txt>
            );
          }
          const mine = m.role === "user";
          return (
            <View key={m.id} style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "85%", backgroundColor: mine ? th.bubble : th.surface2, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6 }}>
              <Txt size={13} color={mine ? th.onBubble : th.ink}>
                {m.text}
              </Txt>
            </View>
          );
        })}
      </ScrollView>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, padding: 8, borderTopWidth: 1, borderTopColor: th.line }}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={tx(C.msgCounsellor, lang)}
          placeholderTextColor={th.ink3}
          multiline
          maxLength={600}
          onSubmitEditing={submit}
          submitBehavior="submit"
          returnKeyType="send"
          accessibilityLabel={tx(C.msgCounsellor, lang)}
          style={{ flex: 1, minHeight: 40, maxHeight: 80, borderWidth: 1, borderColor: th.line, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 8, fontSize: lang === "hi" ? 17 : 15, color: th.ink, backgroundColor: th.surface2, fontFamily: lang === "hi" ? "NotoSansDevanagari_400Regular" : "Inter_400Regular" }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          onPress={submit}
          disabled={!text.trim()}
          style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: th.blue, opacity: !text.trim() ? 0.4 : pressed ? 0.75 : 1 })}
        >
          <Icon name="send" size={18} color="#FFFFFF" />
        </Pressable>
      </View>
    </View>
  );
}
