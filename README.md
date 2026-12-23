# MSME Saathi — Android app (Hindi + English) + API

Monorepo: `apps/mobile` (Expo SDK 58, Expo Router) · `apps/api` (Fastify + Prisma, OpenAPI at `/docs`) · `packages/shared` (KB, rules, pipeline, i18n).
No keys needed: without an LLM key the rules router answers; without OCR/STT keys the manual doc picker and keyboard mic are the fallback.

## 1. Run the API (laptop)
```bash
npm install
cp .env.example .env          # set SESSION_SECRET; optional provider keys
npm run api                   # http://<LAN-IP>:8787 · Swagger: /docs
```
The startup banner prints the LAN URL. Phone and laptop must be on the same Wi-Fi.

## 2. Run the app in Expo Go (Android + iPhone)
```bash
npm run mobile                # = cd apps/mobile && npx expo start
```
Scan the QR code with Expo Go (Android) or the Camera app (iPhone). In development the app
finds the API automatically at `http://<Metro host>:8787`.

## 3. Build the APK
```bash
cd apps/mobile
npx eas-cli@latest login      # free Expo account, once
npm run build:apk             # eas build -p android --profile preview → APK download link
```
Local alternative (needs JDK 17 + Android SDK): `npm run build:apk:local`
→ `apps/mobile/android/app/build/outputs/apk/release/app-release.apk`.

The preview APK points to `EXPO_PUBLIC_API_URL` in `apps/mobile/eas.json` (default `http://192.168.1.2:8787`).
Plain HTTP is allowed only for private LAN hosts; public servers must be HTTPS. No secrets are in the APK.

## 4. Change the server URL on the phone
Long-press the orb logo → Demo tools → Server URL → *Save & test*. Toggle *Allow LAN HTTP* for a laptop server.

**HTTPS from anywhere (no LAN needed):** run `npm run api`, then `npm run tunnel` in a second terminal (needs `brew install cloudflared`).
Copy the `https://….trycloudflare.com` URL it prints and paste it as the Server URL → *Save & test* (no LAN HTTP toggle needed).
The URL changes on every run; it is a free quick tunnel with no account and no key.
Demo tools also load the Meena/Rohit personas, reset the phone and send the panel test prompts.

## Tests
`npm run test:unit` (vitest) · `cd apps/mobile && npx tsc --noEmit`
