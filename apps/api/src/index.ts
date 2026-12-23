import { buildServer, startHousekeeping } from "./server";
import { systemInfo } from "./routes/dashboard";
import os from "node:os";

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || "0.0.0.0";
const app = await buildServer();
await app.listen({ port, host });
startHousekeeping();
const s = systemInfo();
const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;
console.log(`
  MSME Saathi API  ·  http://localhost:${port}   ${lan ? `·  LAN: http://${lan}:${port}  (put this in the app's server URL)` : ""}
  Docs: /docs   Health: /v1/health
  LLM: ${s.llm.active} (${s.llm.routerModel})   STT: ${s.speech.stt_active}   TTS: ${s.speech.tts_active}   OCR: ${s.ocr.chain.join(" → ")}
  Content ${s.content.version} · ${s.content.needs_verification}/${s.content.items} items pending verification · rules ${s.rules_version}
`);
