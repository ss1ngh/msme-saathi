import { useColorScheme } from "react-native";

// One accent (deep teal) for main buttons, active tab and links. Green / amber / red only for status.
// Keys kept from v1 so every screen picks up the new palette: `blue`/`navy` now mean the accent.
export const light = {
  bg: "#FAFAF7",
  bg2: "#F3F4F1",
  surface: "#FFFFFF",
  surface2: "#F5F5F2",
  ink: "#111827",
  ink2: "#4B5563",
  ink3: "#6B7280",
  line: "#E5E7EB",
  blue: "#0F766E",
  blueSoft: "#E6F4F2",
  green: "#15803D",
  greenSoft: "#E8F6EC",
  amber: "#B45309",
  amberSoft: "#FEF3E2",
  red: "#B91C1C",
  redSoft: "#FDECEC",
  navy: "#0F766E",
  onNavy: "#FFFFFF",
  bubble: "#1F2937",
  onBubble: "#FFFFFF",
};
export type Theme = typeof light;
export const dark: Theme = {
  bg: "#0B0F14",
  bg2: "#111720",
  surface: "#161C25",
  surface2: "#1C2430",
  ink: "#F3F4F6",
  ink2: "#C4C9D2",
  ink3: "#9AA1AD",
  line: "#2A323E",
  blue: "#2DD4BF",
  blueSoft: "#123532",
  green: "#4ADE80",
  greenSoft: "#123222",
  amber: "#FBBF24",
  amberSoft: "#3A2C0E",
  red: "#F87171",
  redSoft: "#3B1414",
  navy: "#0F766E",
  onNavy: "#FFFFFF",
  bubble: "#374151",
  onBubble: "#FFFFFF",
};

export const R = 16; // card radius

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}

export const FONTS = {
  en: { 400: "Inter_400Regular", 500: "Inter_500Medium", 600: "Inter_600SemiBold", 700: "Inter_700Bold" },
  hi: { 400: "NotoSansDevanagari_400Regular", 500: "NotoSansDevanagari_500Medium", 600: "NotoSansDevanagari_600SemiBold", 700: "NotoSansDevanagari_700Bold" },
} as const;
export type Weight = 400 | 500 | 600 | 700;

const DEVANAGARI = /[ऀ-ॿ]/;
/** Pick the font by script, not just by app language, so mixed content never renders with a missing-glyph font. */
export function fontFor(text: string | undefined, lang: "hi" | "en", w: Weight = 400) {
  const hi = lang === "hi" || (text ? DEVANAGARI.test(text) : false);
  return (hi ? FONTS.hi : FONTS.en)[w];
}

/** Type scale: body 17, Hindi +1 with 1.6× line height; sizes ≥19 (titles) are used as given. */
export function scaled(size: number, hindi: boolean) {
  const base = size >= 19 ? size : Math.min(18, size + 3);
  const fs = hindi && size < 19 ? base + 1 : base;
  return { fontSize: fs, lineHeight: Math.round(fs * (hindi ? 1.6 : 1.45)) };
}
