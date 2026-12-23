/** AES-256-GCM encryption at rest for uploaded documents. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../env";

export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");

function key(): Buffer {
  const hex = (process.env.UPLOAD_KEY || "").trim();
  if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, "hex");
  return crypto.createHash("sha256").update("saathi-upload:" + (process.env.SESSION_SECRET || "dev-only-secret")).digest();
}

export function encryptToDisk(id: string, data: Buffer): string {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(data), c.final()]);
  const file = path.join(UPLOAD_DIR, id + ".enc");
  fs.writeFileSync(file, Buffer.concat([iv, c.getAuthTag(), enc]));
  return file;
}

export function decryptFromDisk(file: string): Buffer {
  const b = fs.readFileSync(file);
  const d = crypto.createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}

export function removeFile(file: string | null | undefined) {
  if (file && file.startsWith(UPLOAD_DIR)) fs.rmSync(file, { force: true });
}
