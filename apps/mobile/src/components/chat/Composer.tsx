/** Attach · input · big round mic (tap to start / stop) · send. Mic shows listening (timer, max 30 s), transcribing and sending, with cancel. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Keyboard, Pressable, TextInput, View } from "react-native";
import { T as UI, tx } from "@saathi/shared";
import { Btn, Icon, Txt } from "../ui";
import { toast } from "../misc";
import { openUpload } from "../UploadSheet";
import { C } from "@/lib/copy";
import { send } from "@/lib/chat";
import { MAX_SECONDS, useVoice } from "@/lib/voice";
import { useLang, useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { tap } from "@/lib/haptics";

function Round({ label, onPress, children, bg, disabled, testID, size = 44 }: { label: string; onPress: () => void; children: React.ReactNode; bg?: string; disabled?: boolean; testID?: string; size?: number }) {
  const th = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={6}
      onPress={() => {
        tap();
        onPress();
      }}
      android_ripple={{ color: "rgba(15,118,110,0.2)", borderless: true }}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: bg || th.surface2,
        borderWidth: bg ? 0 : 1,
        borderColor: th.line,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
        transform: [{ scale: pressed ? 0.94 : 1 }],
      })}
    >
      {children}
    </Pressable>
  );
}

/** Simple animated level bars while listening. */
function Bars() {
  const th = useTheme();
  const vals = useRef([0, 1, 2, 3, 4].map(() => new Animated.Value(0.3))).current;
  useEffect(() => {
    const loops = vals.map((v, i) =>
      Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: 280 + i * 70, useNativeDriver: true }), Animated.timing(v, { toValue: 0.3, duration: 280 + i * 70, useNativeDriver: true })])),
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [vals]);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, height: 28 }}>
      {vals.map((v, i) => (
        <Animated.View key={i} style={{ width: 5, height: 28, borderRadius: 3, backgroundColor: th.blue, transform: [{ scaleY: v }] }} />
      ))}
    </View>
  );
}

export function Composer() {
  const th = useTheme();
  const lang = useLang();
  const busy = useStore((s) => s.busy);
  const live = useStore((s) => s.caseStatus === "in_progress");
  const [text, setText] = useState("");
  const notice = useCallback((m: string) => toast(m), []);
  const voice = useVoice(notice);

  const submit = () => {
    // Close the keyboard so the answer (and the tab bar) are fully visible.
    Keyboard.dismiss();
    const q = text.trim();
    if (!q) return;
    setText("");
    send(q, "text");
  };

  if (voice.state !== "idle") {
    const label = voice.state === "listening" ? C.listening : voice.state === "transcribing" ? C.transcribing : C.sending;
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 10, borderTopWidth: 1, borderTopColor: th.line, backgroundColor: th.surface }}>
        {voice.state === "listening" ? <Bars /> : <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: th.blue }} />}
        <View style={{ flex: 1 }}>
          <Txt w={600} size={14}>
            {tx(label, lang)}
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
    );
  }

  return (
    <View style={{ borderTopWidth: 1, borderTopColor: th.line, backgroundColor: th.surface }}>
      {live ? (
        <Txt size={11.5} w={600} color={th.green} style={{ paddingHorizontal: 14, paddingTop: 6 }}>
          ● {tx(C.connectedCounsellor, lang)}
        </Txt>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 10 }}>
        <Round testID="composer-upload" label={tx(C.uploadTitle, lang)} onPress={openUpload}>
          <Icon name="attach-outline" size={24} color={th.ink2} />
        </Round>
        <TextInput
          testID="composer-input"
          value={text}
          onChangeText={setText}
          placeholder={live ? tx(C.msgCounsellor, lang) : tx(UI.ph, lang)}
          placeholderTextColor={th.ink3}
          multiline
          maxLength={600}
          onSubmitEditing={submit}
          submitBehavior="submit"
          returnKeyType="send"
          accessibilityLabel={tx(UI.ph, lang)}
          maxFontSizeMultiplier={1.4}
          style={{ flex: 1, minHeight: 46, maxHeight: 130, borderWidth: 1, borderColor: th.line, borderRadius: 23, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, fontSize: lang === "hi" ? 18 : 17, color: th.ink, backgroundColor: th.surface2, fontFamily: lang === "hi" ? "NotoSansDevanagari_400Regular" : "Inter_400Regular" }}
        />
        {text.trim() ? (
          <Round testID="composer-send" label="Send" onPress={submit} bg={th.blue} disabled={busy && !live} size={56}>
            <Icon name="send" size={22} color="#FFFFFF" />
          </Round>
        ) : (
          <Round testID="composer-mic" label={tx(C.byVoice, lang)} onPress={voice.start} bg={th.navy} disabled={busy} size={56}>
            <Icon name="mic-outline" size={28} color="#FFFFFF" />
          </Round>
        )}
      </View>
    </View>
  );
}
