/** Deep link from the SIDBI website / partner QR: saathi://start?src=sidbi&partner=B (D1, D17). */
import { Redirect, useLocalSearchParams } from "expo-router";
import { normPartner } from "@saathi/shared";
import { get, set } from "@/lib/store";

export default function Start() {
  const p = useLocalSearchParams<{ src?: string; source?: string; partner?: string; lang?: string }>();
  const source = String(p.src || p.source || "sidbi").slice(0, 40);
  const s = get();
  // A new channel attribution only applies to a phone that has not started a session yet.
  if (!s.sessionId) set({ source, partner: normPartner(p.partner || (source === "sidbi" ? "A" : s.partner)), ...(p.lang === "en" || p.lang === "hi" ? { lang: p.lang } : {}) });
  return <Redirect href="/" />;
}
