/** Keeps the case stream alive and shows a bottom-right chat icon only while a minimised counsellor chat is active. */
import React, { useEffect } from "react";
import { Pressable, View } from "react-native";
import { router, usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tx } from "@saathi/shared";
import { Icon } from "../ui";
import { C } from "@/lib/copy";
import { backfillCounsellorTranslations, watchCase } from "@/lib/chat";
import { counsellorChatActive, set, useLang, useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { tap } from "@/lib/haptics";

export function CounsellorHost() {
  const th = useTheme();
  const lang = useLang();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const caseId = useStore((s) => s.caseId);
  const caseStatus = useStore((s) => s.caseStatus);
  const minimized = useStore((s) => s.counsellorMinimized);
  const active = useStore(counsellorChatActive);
  const hydrated = useStore((s) => s.hydrated);

  // Repair older persisted counsellor messages that never got the other language.
  useEffect(() => {
    if (hydrated) backfillCounsellorTranslations();
  }, [hydrated]);

  // Keep listening for the counsellor's first reply and later messages from any app screen.
  useEffect(() => {
    if (caseId && caseStatus !== "closed" && caseStatus !== "resolved") watchCase();
  }, [caseId, caseStatus]);

  // Open the dedicated full-screen chat the moment a counsellor actually replies,
  // unless the user has already minimised it.
  useEffect(() => {
    if (active && !minimized && pathname !== "/counsellor") {
      router.push("/counsellor");
    }
  }, [active, minimized, pathname]);

  if (!active || !minimized || pathname === "/counsellor") return null;

  const onChatScreen = pathname === "/chat" || pathname.endsWith("/chat");
  const bottom = insets.bottom + (onChatScreen ? 138 : 78);

  return (
    <View pointerEvents="box-none" style={{ position: "absolute", right: 14, bottom, zIndex: 60, elevation: 12 }}>
      <Pressable
        testID="counsellor-minimized-icon"
        accessibilityRole="button"
        accessibilityLabel={tx(C.reopenChat, lang)}
        onPress={() => {
          tap();
          set({ counsellorMinimized: false });
        }}
        style={({ pressed }) => ({
          width: 56,
          height: 56,
          borderRadius: 28,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: th.green,
          opacity: pressed ? 0.82 : 1,
          shadowColor: "#0B1F46",
          shadowOpacity: 0.25,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 4 },
        })}
      >
        <Icon name="chatbubbles-outline" size={26} color="#FFFFFF" />
        <View
          style={{
            position: "absolute",
            top: 6,
            right: 6,
            width: 10,
            height: 10,
            borderRadius: 5,
            backgroundColor: "#FBBF24",
            borderWidth: 1.5,
            borderColor: th.green,
          }}
        />
      </Pressable>
    </View>
  );
}
