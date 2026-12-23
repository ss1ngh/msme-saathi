/** Applies the Prisma schema to the configured database (DATABASE_URL defaults to SQLite under apps/api/data). */
import { execSync } from "node:child_process";
import { API_ROOT } from "./env";

execSync("npx prisma db push --skip-generate", { cwd: API_ROOT, stdio: "inherit", env: process.env });
await import("./seed");
