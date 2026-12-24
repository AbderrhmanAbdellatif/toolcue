import { Index } from "./index.js";

const DEPTH = 100;
const KEPT = 8;
const kept = new Map<string, Index>();

function indexOf(tools: object): Index {
  const key = JSON.stringify(tools);
  const index = kept.get(key) ?? new Index();
  if (index.size === 0) index.add(tools);
  kept.delete(key);
  kept.set(key, index);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return index;
}

/**
 * Ranks the deferred tools of the AI SDK, for `toolSearch({ search })`.
 *
 * ```ts
 * import { toolSearch } from "ai";
 * import { search } from "toolcue/ai";
 *
 * const tools = { search: toolSearch({ search }), ...deferredTools };
 * ```
 */
export function search({
  query,
  tools,
}: {
  query: string;
  tools: { name: string; description?: string }[];
}): string[] {
  return indexOf(tools)
    .search(query, DEPTH)
    .map((hit) => hit.name);
}
