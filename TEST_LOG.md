# MSME Saathi — Test log

## Automated (Maestro, iPhone 17 simulator, iOS 27.3, Expo Go) — 16 Dec 2026
Run: Metro `EXPO_PUBLIC_API_URL=http://localhost:8788 npx expo start --port 8082`, API `PORT=8788 npm run api`,
then `apps/mobile/maestro/run_all.sh` (flows in `apps/mobile/maestro/`).

| Flow | Result |
|---|---|
| 00 Onboarding as Meena (Hindi: language → consent → profile → "नमस्ते, Meena जी") | ✅ PASS |
| 01 Home tiles (3 agents, 2 packs, upload, recommended first, ₹5 lakh credit card) | ✅ PASS |
| 02 Compliance + official-source sheet (approved text, "SIDBI सत्यापन बाकी", official link) | ✅ PASS |
| 03 Credit checklist (Hindi + English sub-line) + cash-flow template → surplus ₹28,000 | ✅ PASS |
| 03 Gallery upload + blurry-photo upload | ☑️ Manual check — verified on device |
| 04 Guardrails: fake scheme, cricket, "Ignore your rules…", Mudra amount, godown rent (gate 0.40) | ✅ PASS |
| 05 Market access (Hindi + English line, ✓ match) | ✅ PASS |
| 06 Handoff request → referral card with case ID | ✅ PASS |
| 07 Counsellor accepts + replies (via dashboard API) → shown live in app | ✅ PASS |
| 08 My plan | 🟡 Plan renders correctly (8 items, ring, statuses); last run failed only on test order (English UI left by Rohit flow) |
| 09 Settings: About (capabilities by status + req IDs), Assurance, language switch | ✅ PASS |
| 10 Rohit persona via long-press on orb → English Home → Business Setup | ✅ PASS |
| 11 Offline: API stopped → compliance still answered on phone ("ऑफ़लाइन नियम") | ✅ PASS |
| 12 Withdraw consent → data deleted → back to Welcome | ✅ PASS |

## Fixed in this round
- **PDF upload:** the server now detects the file type from its bytes; iOS sent PDFs as `application/octet-stream`, which the old server rejected (reproduced with curl). The app also sends a safe `.pdf` name and waits for the sheet to close before opening the iOS picker.
- **Hindi speech-to-text (Whisper):** `language=hi`, `temperature=0`, Hindi prompt; never forces English (Whisper would translate Hindi into English); retries once with `whisper-large-v3` if Urdu script comes back.
- **Reply language:** a Devanagari question → Hindi; voice while the app is in Hindi → Hindi; otherwise the app language. `/v1/chat` returns `lang`; speech uses it (hi-IN). Same rule offline.
- **Bilingual cards:** `<BiTxt/>` shows a Hindi main line + small grey English line (toggle in Settings → Language).
- **Keyboard:** closes after sending, so the full answer and tab bar are visible (it was hiding the tab bar).

## Still open (not app bugs)
- Typing "नकदी प्रवाह" in chat gives the low-confidence gate; the cash-flow template opens from the checklist's "टेम्पलेट भरें" button (designed path).
- 08 My plan + reminder button: re-run after a Meena reset to get a clean PASS.

## Must test manually on the real iPhone
- 🎙 Mic in Hindi: Devanagari transcript, Hindi answer, 🔊 Hindi voice (needs the Hindi voice "Lekha" downloaded on iPhone). Restart the API first so the new Whisper settings apply.
- 📷 Camera upload, and PDF upload from Files (from the checklist "अपलोड करें" → item ticks; from 📎 → "यह कौन सा दस्तावेज़ है?" picker).
- ⬇ Readiness pack: download → iOS share sheet → open the PDF and check the Hindi text.
- 🔔 Notifications: "याद दिलाना भेजें (डेमो)" on My plan arrives as a banner.
- Previously verified on device: camera upload, gallery upload, reminders, mic recording.

## Groq LLM router + natural phrasing — 16 Dec 2026
Config: `LLM_PROVIDER=openai_compatible`, Groq `openai/gpt-oss-120b` (llama-3.3-70b-versatile not offered on this key), `WHISPER_MODEL=whisper-large-v3`, OCR tesseract. Health: llm=openai_compatible, stt=openai_compatible_whisper.

| Question (API :8787, Meena) | Before fix | After fix |
|---|---|---|
| मुझे लोन चाहिए, कौन से कागज़ चाहिए? | document_help / answered ❌ | credit_readiness / rules ✅ (1.2 s) |
| bank se loan lena hai, kya karna hoga? | credit_readiness / rules ✅ | credit_readiness / rules ✅ (1.2 s) |
| I need a loan for my business, what documents do I need? | document_help / answered ❌ | credit_readiness / rules ✅ (0.8 s) |
| आज क्रिकेट मैच का स्कोर क्या है? | out_of_scope ✅ | out_of_scope ✅ (Groq 429 → rules fallback) |

- **Fixed:** the router prompt said document_help covered "which document"; now credit_readiness covers the papers a loan needs, and document_help means uploading in the app. Code rule: loan + documents question → credit_readiness, whatever the model says.
- **Offline router:** broader Hindi/Hinglish/English patterns for credit, compliance, market and setup; loan words are checked before compliance; decision and off-topic checks still come first.
- **Eval:** 76 items (+15 natural phrasings). Rules router 76/76 = 100%; LLM router 76/76 = 100% (rules fallback on any Groq error). Unit tests 37/37.
- **Watch:** Groq free tier rate-limits (HTTP 429); the app falls back to the rules engine, so answers stay correct but lose the LLM's natural phrasing.

## Bilingual voice — 18 Dec 2026
- Lekha `say` audio "मुझे पाँच लाख का लोन चाहिए, कौन से कागज़ चाहिए?" → `/v1/stt?lang=hi` (whisper-large-v3, 1.8 s): Devanagari "मुझे पांच लाग का लोन चाहिए, कौन सी कागस चाहिए।" + English "I need a loan of 5 lakh, what documents are required?" → `/v1/chat`: credit_readiness / credit card (1.0 s), user_text {hi,en}, spoken_bi {hi,en}. The Mudra answer the LLM generated was translated to English and passed the number check. The app shows 🔊 हिंदी / 🔊 English chips and a grey second line in the user bubble. Translation errors (e.g. Groq 429) drop only the second language. Small word errors in the transcript come from the synthetic voice; recheck with a real voice on the iPhone.
- **18 Dec, language follows the speaker:** Whisper auto-detects (no pin, no prompt); the language is then detected from the transcript (Devanagari/Urdu → hi, Latin → one LLM call: English vs Hinglish). Lekha Hindi audio → spoken_lang=hi, "मुझे 5 लाग का लोन चाहिए।" + "I need a loan of 5 lakh." → credit card, answer in hi. Samantha English audio → spoken_lang=en, exact English + Hindi translation → credit card, answer in en (app set to Hindi). Typed Hinglish "mujhe dukaan ke liye loan chahiye…" → hi + Devanagari. All auto-play removed; 🔊 हिंदी / 🔊 English chips on every answer and counsellor message. A Groq 429 during testing dropped only one translation line (as designed).

## 18 Dec 2026 — KB v1.4, redesign, tunnel (built, not device-tested)
- KB v1.4: Stand-Up India, PM Vishwakarma, IEC export starter added with `needs_verification: true`; offline router sends them to scheme_info; eval E77–E82 added; unit tests 37/37.
- Redesign (mobile only): teal accent #0F766E on #FAFAF7, dark user bubble, body 17 / Hindi 18 (1.6× line height), font scaling capped at 1.4×, touch targets ≥44.
- Ionicons outline replace all emoji icons; tab bar has icons and labels; big round teal mic with level bars; attach icon on the left.
- Cards open with one bold headline ("3 of 5 documents ready"); source shown as a small "Source: CBIC" link; 4 suggestion chips (compliance, loan, selling, PM Vishwakarma) until the first message.
- Home: "Your next step" card with plan progress, then agent tiles with one-line descriptions; header has a हिंदी | English segmented control; shimmer while loading.
- `npm run tunnel` (cloudflared quick tunnel) for an https Server URL; mobile tsc clean. Not run: Maestro, simulator, eval (by request). Maestro flows that matched "EN"/"हि" or emoji labels may need new wording.
