/** Loads .env (repo root, then apps/api) and exposes paths. Import this first. */
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

export const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_ROOT = path.resolve(API_ROOT, "..", "..");
for (const f of [path.join(API_ROOT, ".env"), path.join(REPO_ROOT, ".env")]) if (fs.existsSync(f)) dotenv.config({ path: f, quiet: true });

export const DATA_DIR = path.resolve(API_ROOT, process.env.DATA_DIR || "data");
fs.mkdirSync(DATA_DIR, { recursive: true });
if (!process.env.DATABASE_URL) process.env.DATABASE_URL = "file:" + path.join(DATA_DIR, "saathi.db");

export function env(k: string, d = ""): string {
  return (process.env[k] || d).trim();
}
export const DEMO_MODE = env("DEMO_MODE", "true") === "true";
export const HOSTING_REGION = env("HOSTING_REGION", "Local laptop (set HOSTING_REGION, e.g. 'AWS ap-south-1 Mumbai')");
