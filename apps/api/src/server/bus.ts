/** In-process pub/sub behind the SSE streams (single Node process for the demo; swap for Redis or pg NOTIFY at scale). */
import { EventEmitter } from "node:events";

const g = globalThis as unknown as { __bus?: EventEmitter };
export const bus = g.__bus ?? new EventEmitter();
bus.setMaxListeners(500);
g.__bus = bus;

export type Topic = "events" | "cases" | `case:${string}`;
export function publish(topic: Topic, data: Record<string, unknown> = {}) {
  bus.emit("msg", { topic, ...data, at: Date.now() });
}
