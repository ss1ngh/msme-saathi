/**
 * Voice input (S1): record with expo-audio (m4a/AAC, max 30 s) → POST /v1/stt?lang= → send as a voice message.
 * States: idle → listening → transcribing → sending. Cancel any time. Permission denial gets a helpful message.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import { tx } from "@saathi/shared";
import { ApiError, ensureSession, uploadMultipart } from "./api";
import { C } from "./copy";
import { send } from "./chat";
import { stopSpeaking } from "./speech";
import { tap, warn } from "./haptics";
import { get } from "./store";

export type VoiceState = "idle" | "listening" | "transcribing" | "sending";
export const MAX_SECONDS = 30;

const RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  isMeteringEnabled: true,
  android: { ...RecordingPresets.HIGH_QUALITY.android, audioSource: "voice_recognition" as const },
};

export type VoiceMeta = { q_hi?: string; q_en?: string; spoken_lang?: "hi" | "en" };
export type VoiceSend = (text: string, channel: "text" | "voice", meta?: VoiceMeta) => Promise<void> | void;

export function useVoice(onNotice: (msg: string) => void, onSend?: VoiceSend) {
  const recorder = useAudioRecorder(RECORDING_OPTIONS);
  const [state, setState] = useState<VoiceState>("idle");
  const [seconds, setSeconds] = useState(0);
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);
  const cancelled = useRef(false);
  const metered = useRef(false);
  const heardSpeech = useRef(false);
  const t = (o: { en: string; hi: string }) => tx(o, get().lang);

  const clearTick = () => {
    if (tick.current) clearInterval(tick.current);
    tick.current = null;
  };
  useEffect(() => clearTick, []);

  const finish = useCallback(async () => {
    clearTick();
    try {
      await recorder.stop();
    } catch {}
    await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    if (cancelled.current) {
      setState("idle");
      return;
    }
    const uri = recorder.uri;
    if (!uri) {
      setState("idle");
      onNotice(t(C.voiceFailed));
      return;
    }
    // A call / screen-share can hold the microphone and record digital silence; don't send silence to Whisper.
    if (metered.current && !heardSpeech.current) {
      setState("idle");
      onNotice(t(C.voiceSilent));
      return;
    }
    setState("transcribing");
    try {
      await ensureSession();
      const lang = get().lang;
      const r = await uploadMultipart<{ text: string; spoken_lang?: "hi" | "en"; text_hi?: string | null; text_en?: string | null }>(`/v1/stt?lang=${lang}`, { uri, name: "speech.m4a", type: "audio/m4a" }, {}, undefined, 25_000);
      const text = (r.text || "").trim();
      if (!text) {
        setState("idle");
        onNotice(t(C.voiceEmpty));
        return;
      }
      setState("sending");
      await (onSend ?? send)(text, "voice", { q_hi: r.text_hi || undefined, q_en: r.text_en || undefined, spoken_lang: r.spoken_lang });
    } catch (e) {
      warn();
      if (e instanceof ApiError && e.code === "stt_unavailable") onNotice(t(C.voiceUnavailable));
      else if (e instanceof ApiError && e.offline) onNotice(t(C.needsNetwork));
      else onNotice(t(C.voiceFailed));
    } finally {
      setState("idle");
    }
  }, [recorder, onNotice, onSend]);

  const start = useCallback(async () => {
    if (state !== "idle") return;
    tap();
    await stopSpeaking();
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      warn();
      Alert.alert("MSME Saathi", t(C.micDenied));
      return;
    }
    try {
      cancelled.current = false;
      metered.current = false;
      heardSpeech.current = false;
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, interruptionMode: "mixWithOthers" });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setSeconds(0);
      setState("listening");
      const t0 = Date.now();
      tick.current = setInterval(() => {
        const s = Math.floor((Date.now() - t0) / 1000);
        setSeconds(s);
        const level = recorder.getStatus().metering;
        if (typeof level === "number" && Number.isFinite(level)) {
          metered.current = true;
          if (level > -50) heardSpeech.current = true;
        }
        if (s >= MAX_SECONDS) finish();
      }, 250);
    } catch {
      setState("idle");
      onNotice(t(C.voiceFailed));
    }
  }, [state, recorder, finish, onNotice]);

  const stop = useCallback(() => {
    if (state !== "listening") return;
    tap();
    finish();
  }, [state, finish]);

  const cancel = useCallback(() => {
    cancelled.current = true;
    if (state === "listening") finish();
    else setState("idle");
  }, [state, finish]);

  return { state, seconds, start, stop, cancel };
}
