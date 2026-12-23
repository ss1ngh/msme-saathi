/** Seeding: nothing is required (content lives in packages/shared/data/kb.json). Purges expired uploads and checks the DB. */
import { db } from "./db";
import { purgeExpired } from "./server/state";
import { KB_LIST } from "@saathi/shared";

const n = await purgeExpired();
const events = await db.event.count();
console.log(`seed: DB ok (${events} events) · ${KB_LIST.length} approved content items · purged ${n} expired upload(s)`);
await db.$disconnect();
