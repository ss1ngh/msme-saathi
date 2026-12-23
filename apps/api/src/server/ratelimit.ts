/** Token-bucket rate limiting per caller and route (in memory; demo scale). */
import type { FastifyReply, FastifyRequest } from "fastify";

const buckets = new Map<string, { tokens: number; at: number }>();

export function rateLimit(perMinute: number) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const who = req.sessionId || req.ip;
    const key = req.routeOptions.url + "|" + who;
    const now = Date.now();
    const b = buckets.get(key) || { tokens: perMinute, at: now };
    b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60_000) * perMinute);
    b.at = now;
    if (b.tokens < 1) {
      buckets.set(key, b);
      return reply.code(429).header("retry-after", "10").send({ error: "rate_limited", message: "Too many requests. Please wait a moment." });
    }
    b.tokens -= 1;
    buckets.set(key, b);
  };
}
