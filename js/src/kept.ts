import { Index } from "./index.js";

/** Indexes that are kept, for agents and users with different tools. */
const KEPT = 8;

const kept = new Map<string, Index>();

/** The index of these tools, each with its server. Built once and kept for the next searches. */
export function indexOf(tools: readonly (readonly [server: string, tool: object])[]): Index {
  const key = JSON.stringify(tools);
  let index = kept.get(key);
  if (!index) {
    index = new Index();
    for (const [server, tool] of tools) index.add(tool, server);
  }
  kept.delete(key);
  kept.set(key, index);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return index;
}
