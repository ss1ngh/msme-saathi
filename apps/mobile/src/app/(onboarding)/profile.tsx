/** Profile, captured once and reused by every agent (D3). Finance details are optional and skipped. */
import React, { useState } from "react";
import { ScrollView, TextInput, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { OPT, T as UI, tx, type Profile } from "@saathi/shared";
import { Btn, Card, Txt } from "@/components/ui";
import { toast } from "@/components/misc";
import { C } from "@/lib/copy";
import { enqueue } from "@/lib/api";
import { get, setProfileLocal, useLang } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { success } from "@/lib/haptics";

export { ErrorBoundary } from "../_layout";

const DISTRICTS = ["Varanasi, Uttar Pradesh", "Pune, Maharashtra", "Lucknow, Uttar Pradesh", "Jaipur, Rajasthan", "Indore, Madhya Pradesh", "Patna, Bihar"];

export default function ProfileScreen() {
  const th = useTheme();
  const lang = useLang();
  const insets = useSafeAreaInsets();
  const prev = get().profile;
  const [p, setP] = useState<Profile>(prev || { name: "", stage: "existing", sector: "handloom", district: "", udyam: "yes", turn: "near40", goal: "500000" });
  const up = (k: keyof Profile, v: string) =>
    setP((x) => {
      const n = { ...x, [k]: v };
      // Keep the profile coherent: an aspiring entrepreneur has no turnover yet and starts a business.
      if (k === "stage" && v === "aspiring") Object.assign(n, { turn: "none", goal: "0", udyam: "no" });
      if (k === "stage" && v === "existing" && x.turn === "none") Object.assign(n, { turn: "lt20", goal: "500000" });
      return n;
    });

  const Field = ({ label, k }: { label: string; k: "stage" | "sector" | "udyam" | "turn" | "goal" }) => (
    <View style={{ gap: 8 }}>
      <Txt w={600} size={13.5} color={th.ink2}>
        {label}
      </Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {Object.entries(OPT[k]).map(([v, b]) => (
          <Btn key={v} kind={p[k] === v ? "blue" : "chip"} label={tx(b, lang)} onPress={() => up(k, v)} accessibilityState={{ selected: p[k] === v }} style={p[k] === v ? { borderRadius: 999, paddingVertical: 6, paddingHorizontal: 12 } : undefined} small />
        ))}
      </View>
    </View>
  );

  const save = () => {
    const district = p.district.trim();
    if (!district) return toast(lang === "hi" ? "कृपया ज़िला चुनें" : "Please choose your district");
    const prof = { ...p, district, name: p.name.trim().slice(0, 40) };
    success();
    setProfileLocal(prof);
    enqueue({ kind: "profile", profile: prof, lang });
    router.replace("/home");
  };

  const input = { borderWidth: 1, borderColor: th.line, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, color: th.ink, backgroundColor: th.surface2, fontFamily: lang === "hi" ? "NotoSansDevanagari_400Regular" : "Inter_400Regular" } as const;

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, gap: 14 }}>
      <Txt size={12.5} color={th.ink3}>
        {tx(C.stepOf, lang).replace("{a}", "2").replace("{b}", "2")}
      </Txt>
      <Txt w={700} size={22}>
        {tx(UI.profile, lang)}
      </Txt>
      <Card style={{ gap: 16 }}>
        <View style={{ gap: 8 }}>
          <Txt w={600} size={13.5} color={th.ink2}>
            {tx(C.name, lang)}
          </Txt>
          <TextInput value={p.name} onChangeText={(v) => up("name", v)} placeholder={tx(C.namePh, lang)} placeholderTextColor={th.ink3} style={input} maxFontSizeMultiplier={1.5} accessibilityLabel={tx(C.name, lang)} />
        </View>
        <Field label={tx(UI.f_stage, lang)} k="stage" />
        <Field label={tx(UI.f_sector, lang)} k="sector" />
        <View style={{ gap: 8 }}>
          <Txt w={600} size={13.5} color={th.ink2}>
            {tx(UI.f_district, lang)}
          </Txt>
          <TextInput value={p.district} onChangeText={(v) => up("district", v)} placeholder="Varanasi, Uttar Pradesh" placeholderTextColor={th.ink3} style={input} maxFontSizeMultiplier={1.5} accessibilityLabel={tx(UI.f_district, lang)} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {DISTRICTS.map((d) => (
              <Btn key={d} kind="chip" label={d.split(",")[0]} onPress={() => up("district", d)} />
            ))}
          </View>
        </View>
        <Field label={tx(UI.f_udyam, lang)} k="udyam" />
        <Field label={tx(UI.f_turn, lang)} k="turn" />
        <Field label={tx(UI.f_goal, lang)} k="goal" />
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Txt size={13.5} color={th.ink2}>
            {tx(UI.f_fin, lang)}
          </Txt>
          <Txt size={13.5} color={th.ink3}>
            {tx(UI.skipped, lang)}
          </Txt>
        </View>
      </Card>
      <Btn label={tx(UI.save, lang)} onPress={save} />
    </ScrollView>
  );
}
