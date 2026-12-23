/** Writes apps/api/openapi.yaml from the live route schemas. */
import fs from "node:fs";
import path from "node:path";
import { buildServer } from "../server";
import { API_ROOT } from "../env";

const app = await buildServer({ logger: false });
await app.ready();
const yaml = app.swagger({ yaml: true });
fs.writeFileSync(path.join(API_ROOT, "openapi.yaml"), yaml);
console.log("wrote apps/api/openapi.yaml (" + yaml.split("\n").length + " lines)");
await app.close();
process.exit(0);
