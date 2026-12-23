/** Seeding: approved KB stays in code; advisory playbook rows and missing risk snapshots are seeded here. */
import { db } from "./db";
import { purgeExpired } from "./server/state";
import { KB_LIST } from "@saathi/shared";
import { seedAdvisoryContent } from "./services/advisoryContent";
import { recomputeRiskSnapshot } from "./services/financialSnapshots";

const n = await purgeExpired();
const advisory = await seedAdvisoryContent();
const sessionsNeedingSnapshot = await db.session.findMany({
  where: { riskSnapshots: { none: { isLatest: true } } },
  select: { id: true },
});
for (const s of sessionsNeedingSnapshot) await recomputeRiskSnapshot(s.id).catch(() => null);
const events = await db.event.count();
console.log(
  `seed: DB ok (${events} events) · ${KB_LIST.length} approved content items · ${advisory} advisory items · ${sessionsNeedingSnapshot.length} financial snapshot(s) · purged ${n} expired upload(s)`,
);
await db.$disconnect();
