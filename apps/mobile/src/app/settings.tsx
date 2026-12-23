import React, { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, Switch, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { capabilities, PERSONAS, tx, type Bi, type Lang } from "@saathi/shared";
import { Btn, Card, Icon, Pill, Txt } from "@/components/ui";
import { toast } from "@/components/misc";
import { C } from "@/lib/copy";
import { api, enqueue, ping } from "@/lib/api";
import { askInChat } from "@/lib/chat";
import { TEST_PROMPTS } from "@/lib/prompts";
import { ensurePermission } from "@/lib/notify";
import { get, resetPhone, set, setProfileLocal, useLang, useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { success, warn } from "@/lib/haptics";
export { ErrorBoundary } from "./_layout";

type Cap = { id: string; status: "live" | "pilot" | "planned"; reqs: string[]; title: Bi; note?: Bi | string };
const CAPS = (capabilities as unknown as { statuses: Record<string, Bi>; capabilities: Cap[] });

const ASSURANCE: Bi[] = [
  { en: "Consent first; withdraw any time from Settings", hi: "पहले सहमति; सेटिंग्स से कभी भी वापस लें" },
  { en: "Data stays in India (India-region hosting)", hi: "डेटा भारत में रहता है (भारत क्षेत्र में होस्टिंग)" },
  { en: "IDs masked to XXXX-1234 before storage; full numbers never kept", hi: "सहेजने से पहले आईडी XXXX-1234 जैसी छिपाई जाती है; पूरा नंबर नहीं रखा जाता" },
  { en: "Uploaded files encrypted; auto-deleted after 24 h in demo mode", hi: "अपलोड फ़ाइलें एन्क्रिप्टेड; डेमो में 24 घंटे बाद अपने-आप हटती हैं" },
  { en: "Scheme facts only from SIDBI-approved, versioned content with sources", hi: "योजना की जानकारी सिर्फ़ SIDBI-स्वीकृत, संस्करण वाली सामग्री और स्रोत से" },
  { en: "Unknown schemes are never guessed; low confidence goes to a counsellor", hi: "अनजानी योजना का अनुमान नहीं; कम भरोसे पर सलाहकार से जोड़ते हैं" },
  { en: "Every step audited; no API keys in the app", hi: "हर कदम का ऑडिट; ऐप में कोई API कुंजी नहीं" },
  { en: "No personal data in analytics events", hi: "विश्लेषण इवेंट में कोई निजी जानकारी नहीं" },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const th = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <Txt w={700} size={12.5} color={th.ink3}>
        {title.toUpperCase()}
      </Txt>
      <Card style={{ gap: 10 }}>{children}</Card>
    </View>
  );
}

export default function Settings() {
  const th = useTheme();
  const lang = useLang();
  const insets = useSafeAreaInsets();
  const { demo } = useLocalSearchParams<{ demo?: string }>();
  const consent = useStore((s) => s.consent);
  const serverUrl = useStore((s) => s.serverUrl);
  const allowHttp = useStore((s) => s.allowHttp);
  const subEnglish = useStore((s) => s.subEnglish);
  const [url, setUrl] = useState(serverUrl);
  const [health, setHealth] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    api<Record<string, unknown>>("/v1/health", { auth: false, timeout: 5000 }).then(setHealth).catch(() => setHealth(null));
  }, [serverUrl]);

  const wipe = (title: string) =>
    Alert.alert(title, tx(C.withdrawQ, lang), [
      { text: tx(C.notNow, lang), style: "cancel" },
      {
        text: tx(C.confirm, lang),
        style: "destructive",
        onPress: async () => {
          warn();
          try {
            if (get().token) await api("/v1/consent", { method: "DELETE" });
          } catch {}
          await resetPhone({ lang });
          toast(tx(C.deleted, lang));
          router.replace("/");
        },
      },
    ]);

  const loadPersona = async (k: "meena" | "rohit") => {
    const p = PERSONAS[k];
    const l = p.lang as Lang;
    await resetPhone({ persona: k, lang: l, source: "sidbi", partner: "A" });
    const { lang: _l, ...profile } = p;
    set({ consent: { at: new Date().toISOString(), reminders: true } });
    setProfileLocal(profile);
    enqueue({ kind: "consent", lang: l, reminders: true });
    enqueue({ kind: "profile", profile, lang: l });
    success();
    router.replace("/home");
  };

  const groups = (["live", "pilot", "planned"] as const).map((st) => [st, CAPS.capabilities.filter((c) => c.status === st)] as const);

  return (
    <View style={{ flex: 1, backgroundColor: th.bg }}>
      <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 10, paddingBottom: 8, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: th.surface, borderBottomWidth: 1, borderBottomColor: th.line }}>
        <Btn kind="plain" small label="‹" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
        <Txt w={700} size={17}>
          {tx(C.settings, lang)}
        </Txt>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: insets.bottom + 32 }}>
        <Section title={tx(C.language, lang)}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Btn style={{ flex: 1 }} kind={lang === "hi" ? "blue" : "ghost"} label="हिन्दी" onPress={() => set({ lang: "hi" })} />
            <Btn style={{ flex: 1 }} kind={lang === "en" ? "blue" : "ghost"} label="English" onPress={() => set({ lang: "en" })} />
          </View>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Txt size={14} style={{ flex: 1 }}>
              {lang === "hi" ? "नीचे दूसरी भाषा की पंक्ति" : "Second-language line below"}
            </Txt>
            <Switch value={subEnglish} onValueChange={(v) => set({ subEnglish: v })} trackColor={{ true: th.blue, false: th.line }} thumbColor="#fff" />
          </View>
        </Section>

        <Section title={tx(C.reminders, lang)}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Icon name="notifications-outline" size={22} />
            <Txt size={14} style={{ flex: 1 }}>
              {tx(C.remindersMyLang, lang)}
            </Txt>
            <Switch
              value={!!consent?.reminders}
              disabled={!consent}
              onValueChange={(v) => {
                set((x) => ({ consent: x.consent ? { ...x.consent, reminders: v } : null }));
                enqueue({ kind: "consent", lang, reminders: v });
                if (v) ensurePermission().catch(() => {});
              }}
              trackColor={{ true: th.blue, false: th.line }}
              thumbColor="#fff"
            />
          </View>
        </Section>

        <Section title={tx(C.dataIndia, lang)}>
          <Btn kind="ghost" label={tx(C.withdraw, lang)} onPress={() => wipe(tx(C.withdraw, lang))} />
          <Btn kind="ghost" label={tx(C.deleteData, lang)} onPress={() => wipe(tx(C.deleteData, lang))} />
        </Section>

        <Section title={tx(C.about, lang)}>
          <Txt size={12.5} color={th.ink2}>
            {health
              ? `API ✓ · LLM ${health.llm} · STT ${health.stt ?? "—"} · TTS ${health.tts} · OCR ${Array.isArray(health.ocr) ? (health.ocr as string[]).join("→") : health.ocr} · ${tx(C.contentVersion, lang)} ${health.content_version} · ${health.hosting_region}`
              : `API ✗ · ${serverUrl}`}
          </Txt>
          {groups.map(([st, list]) => (
            <View key={st} style={{ gap: 6 }}>
              <Pill tone={st === "live" ? "ok" : st === "pilot" ? "warn" : "info"} text={tx(CAPS.statuses[st], lang)} />
              {list.map((c) => (
                <View key={c.id} style={{ flexDirection: "row", gap: 8 }}>
                  <Txt size={13} style={{ flex: 1 }}>
                    • {tx(c.title, lang)}
                    {c.note ? <Txt size={11.5} color={th.amber}>{"  " + (typeof c.note === "string" ? c.note : tx(c.note, lang))}</Txt> : null}
                  </Txt>
                  <Txt size={11} color={th.ink3}>
                    {c.reqs.join(" ")}
                  </Txt>
                </View>
              ))}
            </View>
          ))}
        </Section>

        <Section title={tx(C.assurance, lang)}>
          {ASSURANCE.map((a, i) => (
            <View key={i} style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
              <Icon name="checkmark-circle-outline" size={20} color={th.green} />
              <Txt size={13.5} style={{ flex: 1 }}>
                {tx(a, lang)}
              </Txt>
            </View>
          ))}
          <Txt w={700} size={13.5} color={th.blue}>
            {tx(C.noAi, lang)}
          </Txt>
        </Section>

        {demo === "1" ? (
          <Section title={tx(C.demoTools, lang)}>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Btn style={{ flex: 1 }} small kind="blue" label="Meena · हिन्दी" onPress={() => loadPersona("meena")} />
              <Btn style={{ flex: 1 }} small kind="blue" label="Rohit · English" onPress={() => loadPersona("rohit")} />
            </View>
            <Btn
              small
              kind="ghost"
              label="Reset this phone"
              onPress={async () => {
                await resetPhone();
                router.replace("/");
              }}
            />
            <Txt w={600} size={13}>
              {tx(C.serverUrl, lang)}
            </Txt>
            <TextInput value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" style={{ borderWidth: 1, borderColor: th.line, borderRadius: 10, padding: 10, color: th.ink, backgroundColor: th.surface2 }} />
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Txt size={13} style={{ flex: 1 }}>
                Allow LAN HTTP
              </Txt>
              <Switch value={allowHttp} onValueChange={(v) => set({ allowHttp: v })} trackColor={{ true: th.blue, false: th.line }} thumbColor="#fff" />
            </View>
            <Btn
              small
              label="Save & test"
              onPress={async () => {
                set({ serverUrl: url.trim().replace(/\/+$/, ""), token: null, sessionId: null });
                toast((await ping()) ? "Server reachable ✓" : "Server not reachable ✗");
              }}
            />
            <Txt w={600} size={13}>
              Test prompts
            </Txt>
            {TEST_PROMPTS.map(([q, l]) => (
              <Pressable
                key={q}
                onPress={() => {
                  askInChat(q);
                  router.navigate("/chat");
                }}
                style={({ pressed }) => ({ borderWidth: 1, borderColor: th.line, borderRadius: 10, padding: 10, opacity: pressed ? 0.7 : 1 })}
              >
                <Txt size={13.5}>{q}</Txt>
                <Txt size={11} color={th.ink3}>
                  {l}
                </Txt>
              </Pressable>
            ))}
          </Section>
        ) : null}
      </ScrollView>
    </View>
  );
}
