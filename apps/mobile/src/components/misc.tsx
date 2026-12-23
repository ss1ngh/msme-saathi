import React, { useEffect, useState } from "react";
import { AppState, Modal, Pressable, ScrollView, View } from "react-native";
import { router, type ErrorBoundaryProps } from "expo-router";
import Svg, { Circle } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tx } from "@saathi/shared";
import { Btn, Icon, Txt } from "./ui";
import { C } from "@/lib/copy";
import { get, useLang, useStore } from "@/lib/store";
import { ping } from "@/lib/api";
import { useTheme } from "@/lib/theme";

export function ProgressRing({ done, total, size = 64 }: { done: number; total: number; size?: number }) {
  const th = useTheme();
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const frac = total ? done / total : 0;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={{ position: "absolute" }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={th.line} strokeWidth={7} fill="none" />
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={th.green} strokeWidth={7} fill="none" strokeDasharray={`${c * frac} ${c}`} strokeLinecap="round" rotation={-90} origin={`${size / 2}, ${size / 2}`} />
      </Svg>
      <Txt w={700} size={15}>
        {done}/{total}
      </Txt>
    </View>
  );
}

/** Network banner with exponential-backoff auto-retry and manual retry; never blocks the UI. */
export function OfflineBanner() {
  const th = useTheme();
  const online = useStore((s) => s.online);
  const connecting = useStore((s) => s.connecting);
  const lang = useLang();
  const [retryKey, setRetryKey] = useState(0);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active" && !get().online) setRetryKey((k) => k + 1);
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (online) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempt = 0;
    const run = async () => {
      const ok = await ping();
      if (cancelled || ok) return;
      attempt++;
      timer = setTimeout(run, Math.min(1000 * 2 ** (attempt - 1), 30000));
    };
    run();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [online, retryKey]);
  if (online) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, backgroundColor: th.amberSoft, paddingVertical: 7, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: th.line }} accessibilityRole="alert">
      <Icon name="cloud-offline-outline" size={20} color={th.amber} />
      <Txt size={12.5} color={th.ink} style={{ flex: 1 }}>
        {tx(connecting ? C.connecting : C.offline, lang)}
      </Txt>
      <Pressable onPress={() => setRetryKey((k) => k + 1)} hitSlop={8} accessibilityRole="button" accessibilityLabel={tx(C.retry, lang)}>
        <Txt w={600} size={12.5} color={th.blue}>
          {tx(C.retry, lang)}
        </Txt>
      </Pressable>
    </View>
  );
}

/** Route-level error boundary: no red screens; offer retry and home. */
export function ScreenError({ error, retry }: ErrorBoundaryProps) {
  const th = useTheme();
  const lang = get().lang;
  return (
    <View style={{ flex: 1, backgroundColor: th.bg, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 }}>
      <Txt w={700} size={18}>
        {tx(C.error, lang)}
      </Txt>
      {__DEV__ ? (
        <Txt size={12} color={th.ink3}>
          {error.message}
        </Txt>
      ) : null}
      <Btn label={tx(C.retry, lang)} onPress={retry} style={{ alignSelf: "stretch" }} />
      <Btn label={tx(C.goHome, lang)} kind="ghost" onPress={() => router.replace("/")} style={{ alignSelf: "stretch" }} />
    </View>
  );
}

/** Simple bottom sheet. */
export function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title?: string; children: React.ReactNode }) {
  const th = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(8,12,30,0.45)" }} onPress={onClose} accessibilityLabel="Close" />
      <View style={{ backgroundColor: th.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, paddingBottom: insets.bottom + 16, gap: 10, maxHeight: "80%" }}>
        <View style={{ alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: th.line, marginBottom: 4 }} />
        {title ? (
          <Txt w={700} size={16}>
            {title}
          </Txt>
        ) : null}
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 10 }}>
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

/** Small transient notice (toast). */
let pushToast: ((m: string) => void) | null = null;
export function toast(m: string) {
  pushToast?.(m);
}
export function ToastHost() {
  const th = useTheme();
  const insets = useSafeAreaInsets();
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    pushToast = (m) => {
      setMsg(m);
      clearTimeout(t);
      t = setTimeout(() => setMsg(null), 3600);
    };
    return () => {
      pushToast = null;
      clearTimeout(t);
    };
  }, []);
  if (!msg) return null;
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 16, right: 16, bottom: insets.bottom + 90, backgroundColor: th.navy, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14 }}>
      <Txt color={th.onNavy} size={13.5}>
        {msg}
      </Txt>
    </View>
  );
}
