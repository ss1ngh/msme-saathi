/** Questions sent when a tile or plan item is tapped (they go through the same pipeline as typed questions). */
import { lakh, type Lang, type Profile } from "@saathi/shared";

export type Journey = "compliance" | "credit" | "market" | "setup" | "counsellor";

export function questionFor(j: Journey, lang: Lang, p: Profile | null): string {
  const goal = Number(p?.goal || 0);
  const hi = lang === "hi";
  switch (j) {
    case "compliance":
      return hi ? "मेरा टर्नओवर बढ़ रहा है। अब मुझे कौन-कौन से अनुपालन करने होंगे?" : "My turnover is growing. Which compliances do I need now?";
    case "credit":
      return goal > 0
        ? hi
          ? `मुझे ${lakh(goal, lang)} की कार्यशील पूंजी चाहिए। क्या तैयारी करूँ?`
          : `I need ${lakh(goal, lang)} working capital. How do I get loan-ready?`
        : hi
          ? "लोन के लिए कौन से दस्तावेज़ तैयार करूँ?"
          : "Which documents should I prepare for a loan?";
    case "market":
      return hi ? "मैं अपने उत्पाद और कहाँ बेच सकती हूँ?" : "Where else can I sell my products?";
    case "setup":
      return hi ? "मैं नया व्यवसाय शुरू करना चाहती हूँ। पहले कदम क्या हैं?" : "I want to start a business. What are the first steps?";
    case "counsellor":
      return hi ? "मैं किसी सलाहकार से बात करना चाहती हूँ" : "I want to talk to a counsellor";
  }
}
