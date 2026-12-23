/** One chat row. Memoised: a new message never re-renders older rows. */
import React, { memo, useEffect, useRef, useState } from "react";
import { Animated, Image, Pressable, View } from "react-native";
import { tx } from "@saathi/shared";
import { Btn, Icon, Pill, Shimmer, SourceChip, Txt } from "../ui";
import { CardView, Rating, Sub } from "../cards/Cards";
import { kbFromJson } from "@saathi/shared";

const KB = kbFromJson();
import { C } from "@/lib/copy";
import { onSpeaking, speak, stopSpeaking } from "@/lib/speech";
import { MsgLang, updateMsg, useLang, type Msg } from "@/lib/store";
import { R, useTheme } from "@/lib/theme";
import { ensureCounsellorTranslation, retryUpload } from "@/lib/chat";

/** Typing / reading / preparing indicator, shown within one frame of sending. */
function Status({ kind }: { kind: string }) {
  const th = useTheme();
  const lang = useLang();
  const label = kind === "__reading__" ? C.reading : kind === "__pack__" ? C.preparingPack : C.thinking;
  return (
    <View style={{ alignSelf: "stretch", gap: 8, backgroundColor: th.surface, borderColor: th.line, borderWidth: 1, borderRadius: R, padding: 14 }} accessibilityLiveRegion="polite">
      <Shimmer lines={3} />
      <Txt size={12} color={th.ink3}>
        {tx(label, lang)}
      </Txt>
    </View>
  );
}

/** Progressive text: reveals words quickly the first time an answer appears (feels like streaming, costs nothing). */
function Reveal({ text, on, id }: { text: string; on?: boolean; id: string }) {
  const words = text.split(/(\s+)/);
  const [n, setN] = useState(on ? 0 : words.length);
  useEffect(() => {
    if (!on) {
      setN(words.length);
      return;
    }
    const step = Math.max(2, Math.ceil(words.length / 18));
    const t = setInterval(() => {
      setN((x) => {
        if (x + step >= words.length) {
          clearInterval(t);
          updateMsg(id, { reveal: false });
          return words.length;
        }
        return x + step;
      });
    }, 28);
    return () => clearInterval(t);
  }, [on, text]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Txt size={14}>{n >= words.length ? text : words.slice(0, n).join("")}</Txt>;
}

function Chip({ id, text, lang, label }: { id: string; text: string; lang: "hi" | "en"; label: string }) {
  const th = useTheme();
  const [playing, setPlaying] = useState(false);
  useEffect(() => onSpeaking((cur) => setPlaying(cur === id)), [id]);
  return (
    <Btn kind="chip" small accessibilityLabel={label} onPress={() => (playing ? stopSpeaking() : speak(text, lang, id))}>
      <Icon name={playing ? "stop-circle-outline" : "volume-high-outline"} size={18} color={th.blue} />
      <Txt w={600} size={12.5} color={th.blue}>
        {label}
      </Txt>
    </Btn>
  );
}

const isDeva = (t?: string) => !!t && /[\u0900-\u097F]/.test(t);

/** Text in both languages, derived from the message even when older messages lack spokenBi. */
function spokenTexts(msg: Msg): { hi: string; en: string; orig: "hi" | "en" } {
  const base = msg.text || msg.spoken || "";
  const orig: "hi" | "en" = msg.lang ?? (isDeva(base) ? "hi" : "en");
  const alt = msg.alt || "";
  const hi = msg.spokenBi?.hi || (orig === "hi" ? base : isDeva(alt) ? alt : "");
  const en = msg.spokenBi?.en || (orig === "en" ? base : alt && !isDeva(alt) ? alt : "");
  return { hi, en, orig };
}

/** Two listen chips (हिंदी / English); starting one stops the other (speak() stops any current speech). */
function Listen({ msg }: { msg: Msg }) {
  const { hi, en } = spokenTexts(msg);
  if (!hi && !en) return null;
  return (
    <View style={{ flexDirection: "row", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
      {hi ? <Chip id={`${msg.id}:hi`} text={hi} lang="hi" label="हिंदी" /> : null}
      {en ? <Chip id={`${msg.id}:en`} text={en} lang="en" label="English" /> : null}
    </View>
  );
}

export const MessageItem = memo(function MessageItem({ msg }: { msg: Msg }) {
  const th = useTheme();
  const lang = useLang();

  if (msg.role === "system") {
    if (msg.text?.startsWith("__")) return <Status kind={msg.text} />;
    return (
      <View style={{ alignSelf: "center", backgroundColor: th.greenSoft, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5, maxWidth: "92%" }} accessibilityLiveRegion="polite">
        <Txt size={12.5} color={th.green} w={600} style={{ textAlign: "center" }}>
          {msg.text}
        </Txt>
      </View>
    );
  }

  if (msg.role === "user") {
    return (
      <View style={{ alignSelf: "flex-end", maxWidth: "84%", alignItems: "flex-end", gap: 4, position: "relative" }}>
        {msg.image ? <Image source={{ uri: msg.image }} style={{ width: 180, height: 220, borderRadius: 12, backgroundColor: th.line }} resizeMode="cover" accessibilityLabel="Uploaded photo" /> : null}
        {msg.fileName ? (
          <View style={{ backgroundColor: th.surface, borderWidth: 1, borderColor: th.line, borderRadius: 12, padding: 10 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><Icon name="document-outline" size={18} /><Txt size={13}>{msg.fileName}</Txt></View>
          </View>
        ) : null}
        {msg.uploadFailed ? (
          <Pressable
            onPress={() => retryUpload(msg.id)}
            accessibilityRole="button"
            accessibilityLabel={tx(C.retry, lang)}
            hitSlop={8}
            style={{ position: "absolute", right: 6, top: 6, width: 34, height: 34, borderRadius: 17, backgroundColor: th.surface, borderWidth: 1, borderColor: th.line, alignItems: "center", justifyContent: "center" }}
          >
            <Icon name="refresh" size={18} color={th.blue} />
          </Pressable>
        ) : null}
        {msg.progress != null ? (
          <View style={{ width: 180, height: 5, borderRadius: 3, backgroundColor: th.line, overflow: "hidden" }} accessibilityLabel={`${tx(C.uploading, lang)} ${Math.round(msg.progress * 100)}%`}>
            <View style={{ width: `${Math.round(msg.progress * 100)}%`, height: 5, backgroundColor: th.blue }} />
          </View>
        ) : null}
        {msg.text && !(msg.image || msg.fileName) ? (
          <View style={{ backgroundColor: th.bubble, borderRadius: 18, borderBottomRightRadius: 4, paddingHorizontal: 14, paddingVertical: 10 }}>
            <Txt size={14} color={th.onBubble}>
              {msg.text}
            </Txt>
            {msg.alt ? (
              <Txt size={12} color={th.onBubble} style={{ opacity: 0.7, marginTop: 2 }}>
                {msg.alt}
              </Txt>
            ) : null}
          </View>
        ) : msg.text ? (
          <Txt size={11.5} color={th.ink3}>
            {msg.text}
          </Txt>
        ) : null}
        {msg.channel === "voice" ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Icon name="mic-outline" size={14} color={th.ink3} />
            <Txt size={11} color={th.ink3}>
              {tx(C.byVoice, lang)}
            </Txt>
          </View>
        ) : null}
      </View>
    );
  }

  // Counsellor messages follow the in-app language toggle; bot answers keep the question's language.
  if (msg.role === "counsellor") return <BotBubble msg={msg} />;
  return (
    <MsgLang.Provider value={msg.lang ?? null}>
      <BotBubble msg={msg} />
    </MsgLang.Provider>
  );
});

function BotBubble({ msg }: { msg: Msg }) {
  const th = useTheme();
  const lang = useLang();
  const isC = msg.role === "counsellor";
  const cards = msg.cards || [];
  const { hi, en, orig } = spokenTexts(msg);
  const primary = isC ? (lang === "hi" ? hi || msg.text : en || msg.text) : msg.text;
  const other = isC ? (lang === "hi" ? en : hi) : "";
  const alt = isC ? (other && other !== primary ? other : "") : msg.alt;

  useEffect(() => {
    if (!isC || !msg.text) return;
    ensureCounsellorTranslation(msg.id, msg.text, orig);
  }, [isC, msg.id, msg.text, orig, msg.alt]);
  return (
    <View style={{ alignSelf: "stretch", maxWidth: "100%" }}>
      <View style={{ backgroundColor: th.surface, borderWidth: 1, borderColor: isC ? th.green : th.line, borderRadius: R, borderTopLeftRadius: 4, padding: 14 }}>
        {isC ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 }}>
            <Pill text={tx(C.counsellor, lang)} tone="ok" />
            <Txt w={600} size={13}>
              {msg.counsellor}
            </Txt>
          </View>
        ) : null}
        {msg.rating ? <Rating msg={msg} /> : null}
        {primary ? <Reveal key={isC ? `${msg.id}:${lang}:${primary}` : msg.id} text={primary} on={msg.reveal} id={msg.id} /> : null}
        {alt ? (
          <Txt size={12} color={th.ink3} style={{ marginTop: 2 }}>
            {alt}
          </Txt>
        ) : null}
        {cards.map((c, i) =>
          c.type === "grounded" ? (
            <View key={i}>
              <Reveal text={c.text} on={msg.reveal} id={msg.id} />
              {c.alt ? <Sub b={c.lang === "hi" ? { hi: c.text, en: c.alt } : { en: c.text, hi: c.alt }} /> : c.verbatim ? <Sub b={{ hi: c.sources.map((s) => KB[s.id]?.text.hi).filter(Boolean).join(" "), en: c.sources.map((s) => KB[s.id]?.text.en).filter(Boolean).join(" ") }} /> : null}
            </View>
          ) : (
            <View key={i} style={i ? { marginTop: 10 } : undefined}>
              <CardView card={c} msg={msg} />
            </View>
          ),
        )}
        {msg.sources?.length && !cards.some((c) => c.type === "compliance" || c.type === "credit" || c.type === "market" || c.type === "setup") ? (
          <View style={{ marginTop: 6 }}>
            {msg.sources.map((s) => (
              <SourceChip key={s.id} src={s} />
            ))}
          </View>
        ) : null}
        {msg.offline ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 6 }}>
            <Icon name="cloud-offline-outline" size={15} color={th.amber} />
            <Txt size={11} color={th.amber}>
              {tx(C.offlineAnswer, lang)}
            </Txt>
          </View>
        ) : null}
        {!msg.rating ? <Listen msg={msg} /> : null}
      </View>
    </View>
  );
}
