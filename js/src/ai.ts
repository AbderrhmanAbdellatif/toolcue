import { indexOf } from "./kept.js";

/** More than the AI SDK takes, so that its `maxResults` alone decides. */
const DEPTH = 100;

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
  return indexOf(tools.map((tool) => ["", tool]))
    .search(query, DEPTH)
    .map((hit) => hit.name);
}
