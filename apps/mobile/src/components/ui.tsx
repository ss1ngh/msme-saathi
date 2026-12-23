/** Base UI: script-aware text, pressables with instant feedback + haptics, cards, chips, pills. */
import React, { memo } from "react";
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, View, type PressableProps, type StyleProp, type TextProps, type TextStyle, type ViewStyle } from "react-native";
import { router } from "expo-router";
import { tx, type Bi, type SourceRef } from "@saathi/shared";
import { Ionicons } from "@expo/vector-icons";
import { fontFor, R, scaled, useTheme, type Weight } from "@/lib/theme";
import { useLang, useStore } from "@/lib/store";
import { tap } from "@/lib/haptics";

type TxtProps = TextProps & { w?: Weight; size?: number; color?: string; children?: React.ReactNode; style?: StyleProp<TextStyle> };

/** Text that picks Inter or Noto Sans Devanagari by script and keeps generous line height so Hindi never clips. */
export const Txt = memo(function Txt({ w = 400, size = 14, color, style, children, ...rest }: TxtProps) {
  const th = useTheme();
  const lang = useLang();
  const str = typeof children === "string" ? children : Array.isArray(children) ? children.filter((c) => typeof c === "string").join("") : undefined;
  const fam = fontFor(str, lang, w);
  return (
    <Text maxFontSizeMultiplier={1.4} {...rest} style={[{ fontFamily: fam, ...scaled(size, fam.startsWith("Noto")), color: color || th.ink }, style]}>
      {children}
    </Text>
  );
});

export type IconName = React.ComponentProps<typeof Ionicons>["name"];
/** Outline icon (Ionicons). Used everywhere an emoji used to stand in for an icon. */
export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color?: string }) {
  const th = useTheme();
  return <Ionicons name={name} size={size} color={color || th.ink2} />;
}

/** Bilingual text helper. */
export function T({ b, ...p }: TxtProps & { b: Bi | string }) {
  const lang = useLang();
  return <Txt {...p}>{tx(b, lang)}</Txt>;
}

/** Small grey line in the other language, from the same Bi object (Hindi main → English below, and vice versa). */
export function EnSub({ b }: { b: unknown }) {
  const th = useTheme();
  const lang = useLang();
  const on = useStore((x) => x.subEnglish);
  if (!on || !b || typeof b !== "object" || !("en" in (b as object))) return null;
  const en = String((b as Record<string, string>)[lang === "hi" ? "en" : "hi"] || "").trim();
  if (!en || en === String((b as Record<string, string>)[lang] || "").trim()) return null;
  return (
    <Txt size={13} color={th.ink3} style={{ marginTop: 2 }}>
      {en}
    </Txt>
  );
}

/** Bilingual text: main line in the app language; in Hindi, the English from the same Bi object below it. */
export function BiTxt({ b, ...p }: TxtProps & { b: Bi }) {
  const lang = useLang();
  return (
    <View>
      <Txt {...p}>{tx(b, lang)}</Txt>
      <EnSub b={b} />
    </View>
  );
}

type BtnProps = Omit<PressableProps, "style" | "children"> & {
  label?: string;
  kind?: "cta" | "ghost" | "blue" | "chip" | "plain";
  small?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
  haptic?: boolean;
  icon?: IconName;
};

export const Btn = memo(function Btn({ label, kind = "cta", small, loading, style, children, onPress, disabled, haptic = true, icon, ...rest }: BtnProps) {
  const th = useTheme();
  const bg = kind === "cta" ? th.navy : kind === "blue" ? th.blue : kind === "chip" ? th.surface2 : kind === "plain" ? "transparent" : th.surface;
  const fg = kind === "cta" || kind === "blue" ? th.onNavy : kind === "chip" ? th.blue : th.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled || loading}
      onPress={(e) => {
        if (haptic) tap();
        onPress?.(e);
      }}
      android_ripple={{ color: "rgba(15,118,110,0.15)", borderless: false }}
      style={({ pressed }) => [
        {
          backgroundColor: bg,
          borderRadius: kind === "chip" ? 999 : 12,
          minHeight: 44,
          paddingVertical: kind === "chip" ? 6 : small ? 9 : 13,
          paddingHorizontal: kind === "chip" ? 12 : small ? 12 : 16,
          borderWidth: kind === "ghost" || kind === "chip" ? 1 : 0,
          borderColor: th.line,
          alignItems: "center",
          justifyContent: "center",
          flexDirection: "row",
          gap: 6,
          opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        },
        style,
      ]}
      {...rest}
    >
      {loading ? <ActivityIndicator color={fg} size="small" /> : null}
      {icon && !loading ? <Icon name={icon} size={small || kind === "chip" ? 18 : 20} color={fg} /> : null}
      {children ?? (label ? <Txt w={600} size={small || kind === "chip" ? 13 : 15} color={fg} style={{ textAlign: "center" }}>{label}</Txt> : null)}
    </Pressable>
  );
});

export function Card({ style, children }: { style?: StyleProp<ViewStyle>; children?: React.ReactNode }) {
  const th = useTheme();
  return <View style={[{ backgroundColor: th.surface, borderColor: th.line, borderWidth: 1, borderRadius: R, padding: 16 }, style]}>{children}</View>;
}

export function Pill({ text, tone = "ok" }: { text: string; tone?: "ok" | "warn" | "block" | "info" }) {
  const th = useTheme();
  const bg = tone === "ok" ? th.greenSoft : tone === "warn" ? th.amberSoft : tone === "info" ? th.blueSoft : th.redSoft;
  const fg = tone === "ok" ? th.green : tone === "warn" ? th.amber : tone === "info" ? th.blue : th.red;
  return (
    <View style={{ backgroundColor: bg, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 2, alignSelf: "flex-start" }}>
      <Txt w={600} size={11.5} color={fg}>
        {text}
      </Txt>
    </View>
  );
}

/** Dated source chip (V5): tapping opens the official-source sheet. */
export const SourceChip = memo(function SourceChip({ src }: { src: SourceRef }) {
  const th = useTheme();
  const lang = useLang();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Source ${src.source} ${src.version}`}
      onPress={() => {
        tap();
        router.push({ pathname: "/source/[id]", params: { id: src.id } });
      }}
      hitSlop={10}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 4, minHeight: 32, marginTop: 6, marginRight: 12, opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name="document-text-outline" size={15} color={th.blue} />
      <Txt size={12} w={500} color={th.blue} style={{ textDecorationLine: "underline" }}>
        {lang === "hi" ? "स्रोत" : "Source"}: {src.source}
      </Txt>
    </Pressable>
  );
});

export function Note({ children }: { children: React.ReactNode }) {
  const th = useTheme();
  return (
    <View style={{ backgroundColor: th.amberSoft, borderRadius: 10, paddingVertical: 7, paddingHorizontal: 10, marginTop: 10 }}>
      <Txt size={12.5} color={th.ink}>
        {children}
      </Txt>
    </View>
  );
}

export function Bar({ value, color }: { value: number; color?: string }) {
  const th = useTheme();
  return (
    <View style={{ height: 6, borderRadius: 9, backgroundColor: th.line, overflow: "hidden", flex: 1 }}>
      <View style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, height: "100%", backgroundColor: color || th.green }} />
    </View>
  );
}

/** Shimmer placeholder lines (loading state instead of dots). */
export function Shimmer({ lines = 3 }: { lines?: number }) {
  const th = useTheme();
  const v = React.useRef(new Animated.Value(0.35)).current;
  React.useEffect(() => {
    const a = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: 650, useNativeDriver: true }), Animated.timing(v, { toValue: 0.35, duration: 650, useNativeDriver: true })]));
    a.start();
    return () => a.stop();
  }, [v]);
  return (
    <View accessibilityLabel="Loading" style={{ gap: 8, paddingVertical: 4, minWidth: 200 }}>
      {Array.from({ length: lines }).map((_, i) => (
        <Animated.View key={i} style={{ height: 12, borderRadius: 6, backgroundColor: th.line, opacity: v, width: i === lines - 1 ? "60%" : "100%" }} />
      ))}
    </View>
  );
}

export const s = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  item: { flexDirection: "row", gap: 10, paddingVertical: 8 },
});
