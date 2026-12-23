/** Dedicated full-screen live counsellor chat. Only reachable once a counsellor has replied to an active case. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  BackHandler,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  TextInput,
  View,
} from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tx } from "@saathi/shared";
import { Btn, Icon, Txt } from "@/components/ui";
import { MessageItem } from "@/components/chat/MessageItem";
import { Bars, Round } from "@/components/chat/Composer";
import { toast } from "@/components/misc";
import { C } from "@/lib/copy";
import { closeCase, sendCounsellor } from "@/lib/chat";
import { counsellorChatActive, set, useLang, useStore, type Msg } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { tap } from "@/lib/haptics";
import { MAX_SECONDS, useVoice } from "@/lib/voice";
export { ErrorBoundary } from "./_layout";

export default function CounsellorChat() {
  const th = useTheme();
  const lang = useLang();
  const insets = useSafeAreaInsets();
  const caseId = useStore((s) => s.caseId);
  const caseStatus = useStore((s) => s.caseStatus);
  const caseClosedBy = useStore((s) => s.caseClosedBy);
  const counsellor = useStore((s) => s.counsellor);
  const profile = useStore((s) => s.profile);
  const messages = useStore((s) => s.counsellorMessages);
  const active = useStore(counsellorChatActive);
  const [text, setText] = useState("");
  const listRef = useRef<FlatList<Msg>>(null);
  const notice = useCallback((m: string) => toast(m), []);
  const sendVoice = useCallback((t: string) => sendCounsellor(t, "voice"), []);
  const voice = useVoice(notice, sendVoice);

  const closed = caseStatus === "closed";

  useEffect(() => {
    if (!caseId || (!active && !closed)) {
      router.replace("/chat");
    }
  }, [caseId, active, closed]);

  const minimize = useCallback(() => {
    set({ counsellorMinimized: true });
    if (router.canGoBack()) router.back();
    else router.replace("/chat");
  }, []);

  useEffect(() => {
    if (!active) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      minimize();
      return true;
    });
    return () => sub.remove();
  }, [active, minimize]);

  const data = useMemo(() => {
    const list = [...messages].reverse();
    if (closed && caseClosedBy) {
      const who =
        caseClosedBy === "user"
          ? profile?.name?.trim() || tx(C.user, lang)
          : tx(C.counsellor, lang);
      list.unshift({
        id: "__closed__",
        role: "system",
        ts: 0,
        text: tx(C.chatClosedBy, lang).replace("{n}", who),
      });
    }
    return list;
  }, [messages, closed, caseClosedBy, profile?.name, lang]);

  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
  }, [messages.length, closed]);

  const renderItem = useCallback(({ item }: { item: Msg }) => <MessageItem msg={item} />, []);

  if (!caseId || (!active && !closed)) return null;

  const submit = () => {
    Keyboard.dismiss();
    const q = text.trim();
    if (!q || !active) return;
    setText("");
    void sendCounsellor(q, "text");
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: th.bg }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <View
        style={{
          paddingTop: insets.top + 6,
          paddingBottom: 8,
          paddingHorizontal: 12,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          borderBottomWidth: 1,
          borderBottomColor: th.line,
          backgroundColor: th.surface,
        }}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: th.greenSoft,
          }}
        >
          <Icon name="chatbubbles-outline" size={20} color={th.green} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt w={700} size={15} numberOfLines={1}>
            {tx(C.connectedCounsellor, lang)}
          </Txt>
          <Txt size={11.5} color={th.ink3} numberOfLines={1}>
            {counsellor || tx(C.counsellor, lang)}
          </Txt>
        </View>

        <View
          accessibilityRole="radiogroup"
          style={{
            flexDirection: "row",
            borderWidth: 1,
            borderColor: th.line,
            backgroundColor: th.surface2,
            borderRadius: 9,
            padding: 2,
          }}
        >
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
                style={({ pressed }) => ({
                  minHeight: 32,
                  justifyContent: "center",
                  paddingHorizontal: 7,
                  borderRadius: 7,
                  backgroundColor: on ? th.blue : "transparent",
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Txt w={600} size={10.5} color={on ? "#FFFFFF" : th.ink2}>
                  {l === "hi" ? "हिंदी" : "English"}
                </Txt>
              </Pressable>
            );
          })}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tx(C.minimize, lang)}
          onPress={() => {
            tap();
            minimize();
          }}
          hitSlop={8}
          style={({ pressed }) => ({
            width: 38,
            height: 38,
            borderRadius: 19,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: th.surface2,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Icon name="remove" size={21} color={th.ink2} />
        </Pressable>
        {!closed ? (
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
            style={({ pressed }) => ({
              width: 38,
              height: 38,
              borderRadius: 19,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: th.surface2,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Icon name="close" size={21} color={th.red} />
          </Pressable>
        ) : null}
      </View>

      <FlatList
        ref={listRef}
        inverted
        data={data}
        keyExtractor={(m) => m.id}
        renderItem={renderItem}
        contentContainerStyle={{ padding: 12, gap: 10, flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        initialNumToRender={14}
        maxToRenderPerBatch={10}
        windowSize={9}
        removeClippedSubviews={Platform.OS === "android"}
      />

      {active ? (
        voice.state !== "idle" ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingHorizontal: 10,
              paddingTop: 10,
              paddingBottom: insets.bottom + 10,
              borderTopWidth: 1,
              borderTopColor: th.line,
              backgroundColor: th.surface,
            }}
          >
            {voice.state === "listening" ? <Bars /> : <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: th.blue }} />}
            <View style={{ flex: 1 }}>
              <Txt w={600} size={14}>
                {tx(voice.state === "listening" ? C.listening : voice.state === "transcribing" ? C.transcribing : C.sending, lang)}
              </Txt>
              {voice.state === "listening" ? (
                <Txt size={12} color={th.ink3}>
                  0:{String(voice.seconds).padStart(2, "0")} / 0:{MAX_SECONDS}
                </Txt>
              ) : null}
            </View>
            <Btn kind="ghost" small label={tx(C.cancel, lang)} onPress={voice.cancel} />
            {voice.state === "listening" ? (
              <Round label={tx(C.stop, lang)} onPress={voice.stop} bg={th.red} size={56}>
                <Icon name="stop" size={24} color="#FFFFFF" />
              </Round>
            ) : null}
          </View>
        ) : (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingHorizontal: 10,
              paddingTop: 10,
              paddingBottom: insets.bottom + 10,
              borderTopWidth: 1,
              borderTopColor: th.line,
              backgroundColor: th.surface,
            }}
          >
            <TextInput
              testID="counsellor-composer-input"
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
              maxFontSizeMultiplier={1.4}
              style={{
                flex: 1,
                minHeight: 46,
                maxHeight: 130,
                borderWidth: 1,
                borderColor: th.line,
                borderRadius: 23,
                paddingHorizontal: 14,
                paddingTop: 10,
                paddingBottom: 10,
                fontSize: lang === "hi" ? 18 : 17,
                color: th.ink,
                backgroundColor: th.surface2,
                fontFamily: lang === "hi" ? "NotoSansDevanagari_400Regular" : "Inter_400Regular",
              }}
            />
            {text.trim() ? (
              <Pressable
                testID="counsellor-composer-send"
                accessibilityRole="button"
                accessibilityLabel={tx(C.send, lang)}
                onPress={submit}
                style={({ pressed }) => ({
                  width: 56,
                  height: 56,
                  borderRadius: 28,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: th.blue,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <Icon name="send" size={22} color="#FFFFFF" />
              </Pressable>
            ) : (
              <Round testID="counsellor-composer-mic" label={tx(C.byVoice, lang)} onPress={voice.start} bg={th.navy} size={56}>
                <Icon name="mic-outline" size={28} color="#FFFFFF" />
              </Round>
            )}
          </View>
        )
      ) : (
        <View
          style={{
            paddingHorizontal: 14,
            paddingTop: 10,
            paddingBottom: insets.bottom + 10,
            borderTopWidth: 1,
            borderTopColor: th.line,
            backgroundColor: th.surface,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tx(C.backToSaathi, lang)}
            onPress={() => {
              if (router.canGoBack()) router.back();
              else router.replace("/chat");
            }}
            style={({ pressed }) => ({
              minHeight: 46,
              borderRadius: 12,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: th.navy,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Txt w={600} size={14} color={th.onNavy}>
              {tx(C.backToSaathi, lang)}
            </Txt>
          </Pressable>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}
