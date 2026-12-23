import React, { useCallback, useEffect, useMemo, useRef } from "react";
import { FlatList, KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { tx } from "@saathi/shared";
import { Header } from "@/components/Header";
import { OfflineBanner } from "@/components/misc";
import { MessageItem } from "@/components/chat/MessageItem";
import { Composer } from "@/components/chat/Composer";
import { Btn, type IconName } from "@/components/ui";
import { C } from "@/lib/copy";
import { send, watchCase } from "@/lib/chat";
import { questionFor } from "@/lib/questions";
import { get, set, useLang, useStore, type Msg } from "@/lib/store";
import { useTheme } from "@/lib/theme";
export { ErrorBoundary } from "../_layout";

const HELLO_ID = "__hello__";

export default function Chat() {
  const th = useTheme();
  const lang = useLang();
  const messages = useStore((s) => s.messages);
  const caseId = useStore((s) => s.caseId);
  const caseStatus = useStore((s) => s.caseStatus);
  const caseClosedBy = useStore((s) => s.caseClosedBy);
  const pending = useStore((s) => s.pendingPrompt);
  const profile = useStore((s) => s.profile);
  const listRef = useRef<FlatList<Msg>>(null);

  // Inverted list: newest first, so the latest message is always at the bottom without manual scrolling.
  const data = useMemo(() => {
    const hello: Msg = { id: HELLO_ID, role: "bot", ts: 0, text: tx(C.chatHello, lang), spoken: tx(C.chatHello, lang) };
    const list = [...messages].reverse();
    if (caseStatus === "closed" && caseClosedBy) {
      const who = caseClosedBy === "user" ? profile?.name?.trim() || tx(C.user, lang) : tx(C.counsellor, lang);
      list.unshift({ id: "__closed__", role: "system", ts: 0, text: tx(C.chatClosedBy, lang).replace("{n}", who) });
    }
    list.push(hello);
    return list;
  }, [messages, lang, caseStatus, caseClosedBy, profile?.name]);

  useEffect(() => {
    watchCase();
  }, [caseId, caseStatus]);

  useFocusEffect(
    useCallback(() => {
      const p = get().pendingPrompt;
      if (p) {
        set({ pendingPrompt: null });
        send(p, "text");
      }
    }, [pending]),
  );

  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
  }, [messages.length, caseStatus]);

  const renderItem = useCallback(({ item }: { item: Msg }) => <MessageItem msg={item} />, []);
  const live = caseStatus === "in_progress";
  const vish = lang === "hi" ? "पीएम विश्वकर्मा योजना में क्या मिलता है?" : "What does PM Vishwakarma give artisans?";
  const suggestions: { key: string; icon: IconName; label: string; q: string }[] = [
    { key: profile?.stage === "aspiring" ? "setup" : "compliance", icon: "shield-checkmark-outline", label: lang === "hi" ? (profile?.stage === "aspiring" ? "काम शुरू करना" : "अनुपालन") : profile?.stage === "aspiring" ? "Start a business" : "Compliance", q: questionFor(profile?.stage === "aspiring" ? "setup" : "compliance", lang, profile) },
    { key: "credit", icon: "wallet-outline", label: lang === "hi" ? "लोन" : "Loan", q: questionFor("credit", lang, profile) },
    { key: "market", icon: "storefront-outline", label: lang === "hi" ? "बेचना" : "Selling", q: questionFor("market", lang, profile) },
    { key: "vishwakarma", icon: "hammer-outline", label: lang === "hi" ? "पीएम विश्वकर्मा" : "PM Vishwakarma", q: vish },
  ];

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: th.bg }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <Header sub={tx(live ? C.connectedCounsellor : C.agentsSub, lang)} />
      <OfflineBanner />
      <FlatList
        ref={listRef}
        inverted
        data={data}
        keyExtractor={(m) => m.id}
        renderItem={renderItem}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        initialNumToRender={12}
        maxToRenderPerBatch={8}
        windowSize={9}
        removeClippedSubviews={Platform.OS === "android"}
      />
      {messages.length === 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 12, paddingBottom: 8 }}>
          {suggestions.map((x) => (
            <Btn key={x.key} kind="chip" icon={x.icon} label={x.label} accessibilityHint={x.q} onPress={() => send(x.q, "text")} />
          ))}
        </ScrollView>
      ) : null}
      <View>
        <Composer />
      </View>
    </KeyboardAvoidingView>
  );
}
