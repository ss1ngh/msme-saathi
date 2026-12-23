import React from "react";
import { Tabs } from "expo-router/js-tabs";
import { T as UI, tx } from "@saathi/shared";
import { Ionicons } from "@expo/vector-icons";
import { useLang } from "@/lib/store";
import { useTheme } from "@/lib/theme";
export { ErrorBoundary } from "../_layout";

type IonName = React.ComponentProps<typeof Ionicons>["name"];
const icon = (off: IonName, on: IonName) => ({ color, focused }: { color: unknown; focused: boolean }) => <Ionicons name={focused ? on : off} size={24} color={String(color)} />;

export default function TabsLayout() {
  const th = useTheme();
  const lang = useLang();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: th.blue,
        tabBarInactiveTintColor: th.ink3,
        tabBarStyle: { backgroundColor: th.surface, borderTopColor: th.line, height: 64, paddingTop: 6 },
        tabBarLabelStyle: { fontFamily: lang === "hi" ? "NotoSansDevanagari_600SemiBold" : "Inter_600SemiBold", fontSize: 13 },
        tabBarAllowFontScaling: false,
        sceneStyle: { backgroundColor: th.bg },
      }}
    >
      <Tabs.Screen name="home" options={{ title: tx(UI.home, lang), tabBarIcon: icon("home-outline", "home") }} />
      <Tabs.Screen name="chat" options={{ title: tx(UI.chat, lang), tabBarIcon: icon("chatbubbles-outline", "chatbubbles") }} />
      <Tabs.Screen name="plan" options={{ title: tx(UI.plan, lang), tabBarIcon: icon("checkbox-outline", "checkbox") }} />
    </Tabs>
  );
}
