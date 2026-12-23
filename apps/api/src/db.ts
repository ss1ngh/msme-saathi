import "./env";
import { PrismaClient } from "@prisma/client";

const g = globalThis as unknown as { __db?: PrismaClient };
export const db = g.__db ?? new PrismaClient();
g.__db = db;
