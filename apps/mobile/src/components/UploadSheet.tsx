/** Upload sheet: camera · gallery · PDF. Opened from the composer, the credit checklist and the home tile. */
import React, { useEffect, useState } from "react";
import { Platform } from "react-native";
import { router } from "expo-router";
import { DOCS, tx } from "@saathi/shared";
import { Btn, Txt } from "./ui";
import { Sheet } from "./misc";
import { C } from "@/lib/copy";
import { pick } from "@/lib/upload";
import { uploadDocument } from "@/lib/chat";
import { get, set, useLang, useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";

let opener: ((v: boolean) => void) | null = null;
export function useUpload() {
  return { open: () => opener?.(true) };
}
export function openUpload() {
  opener?.(true);
}

export function UploadHost() {
  const th = useTheme();
  const lang = useLang();
  const expect = useStore((s) => s.expectDoc);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    opener = setVisible;
    return () => {
      opener = null;
    };
  }, []);
  const choose = async (kind: "camera" | "gallery" | "pdf") => {
    setVisible(false);
    // iOS cannot present a picker while the sheet is still animating away.
    await new Promise((r) => setTimeout(r, Platform.OS === "ios" ? 450 : 50));
    const f = await pick(kind);
    if (!f) {
      set({ expectDoc: null });
      return;
    }
    router.navigate("/chat");
    uploadDocument(f);
  };
  return (
    <Sheet
      visible={visible}
      onClose={() => {
        setVisible(false);
        if (get().expectDoc) set({ expectDoc: null });
      }}
      title={tx(C.uploadTitle, lang) + (expect ? ` · ${tx(DOCS[expect], lang)}` : "")}
    >
      <Btn kind="ghost" icon="camera-outline" label={tx(C.camera, lang)} onPress={() => choose("camera")} />
      <Btn kind="ghost" icon="images-outline" label={tx(C.gallery, lang)} onPress={() => choose("gallery")} />
      <Btn kind="ghost" icon="document-outline" label={tx(C.pdf, lang)} onPress={() => choose("pdf")} />
      <Txt size={12} color={th.ink3}>
        {tx(C.fullNumbers, lang)}
      </Txt>
    </Sheet>
  );
}
