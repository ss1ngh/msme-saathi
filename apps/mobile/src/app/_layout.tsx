/** Root: fonts + hydrate behind the orb splash (target < 3 s), notifications, toasts, upload sheet. */
import React, { useEffect, useState } from "react";
import { View } from "react-native";
import { Stack, SplashScreen } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useFonts, Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from "@expo-google-fonts/inter";
import {
  NotoSansDevanagari_400Regular,
  NotoSansDevanagari_500Medium,
  NotoSansDevanagari_600SemiBold,
  NotoSansDevanagari_700Bold,
} from "@expo-google-fonts/noto-sans-devanagari";
import { ScreenError, ToastHost } from "@/components/misc";
import { UploadHost } from "@/components/UploadSheet";
import { CounsellorHost } from "@/components/chat/CounsellorHost";
import { hydrate, useStore } from "@/lib/store";
import { flushQueue } from "@/lib/api";
import { setupNotifications } from "@/lib/notify";
import { useTheme } from "@/lib/theme";

SplashScreen.preventAutoHideAsync().catch(() => {});

export function ErrorBoundary(p: React.ComponentProps<typeof ScreenError>) {
  return <ScreenError {...p} />;
}

export default function Root() {
  const th = useTheme();
  const hydrated = useStore((s) => s.hydrated);
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    NotoSansDevanagari_400Regular,
    NotoSansDevanagari_500Medium,
    NotoSansDevanagari_600SemiBold,
    NotoSansDevanagari_700Bold,
  });
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    hydrate().then(() => flushQueue());
    // Never hold the splash longer than 2.5 s, even if fonts are slow: system fonts are a fine fallback.
    const t = setTimeout(() => setTimedOut(true), 2500);
    return () => clearTimeout(t);
  }, []);

  const ready = hydrated && (fontsLoaded || !!fontError || timedOut);
  useEffect(() => {
    if (!ready) return;
    SplashScreen.hideAsync().catch(() => {});
    // After the Stack is mounted so a notification cold-start tap can route to My Action Plan.
    setupNotifications().catch(() => {});
  }, [ready]);
  if (!ready) return null;

  return (
    <View style={{ flex: 1, backgroundColor: th.bg }}>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: th.bg }, animation: "slide_from_right" }}>
        <Stack.Screen name="index" options={{ animation: "none" }} />
        <Stack.Screen name="start" options={{ animation: "none" }} />
        <Stack.Screen name="(onboarding)" options={{ animation: "fade" }} />
        <Stack.Screen name="(tabs)" options={{ animation: "fade" }} />
        <Stack.Screen name="settings" />
        <Stack.Screen name="counsellor" />
        <Stack.Screen name="source/[id]" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
      </Stack>
      <CounsellorHost />
      <UploadHost />
      <ToastHost />
    </View>
  );
}
