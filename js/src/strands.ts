import { indexOf } from "./kept.js";

/** What is read of a Strands tool. Only the tools of an MCP server have a client. */
interface Tool {
  readonly name: string;
  readonly description: string;
  readonly toolSpec: { readonly inputSchema?: unknown };
  readonly mcpClient?: { readonly serverVersion?: { readonly name: string } | undefined };
}

/**
 * Ranks the deferred tools of Strands Agents, for `Offload.defer(target, { searchStrategy })`.
 *
 * ```ts
 * import { Agent } from "@strands-agents/sdk";
 * import { Offload } from "@strands-agents/sdk/context-manager";
 * import { searchStrategy } from "toolcue/strands";
 *
 * const defer = Offload.defer("toolSpecs", { search: "client", searchStrategy });
 * const agent = new Agent({ tools, contextManager: { strategies: [defer] } });
 * ```
 */
export const searchStrategy = {
  async search<T extends Tool>({
    query,
    tools,
    limit,
  }: {
    readonly query: string;
    readonly tools: readonly T[];
    readonly limit: number;
  }): Promise<T[]> {
    const index = indexOf(
      tools.map(({ name, description, toolSpec, mcpClient }) => [
        mcpClient?.serverVersion?.name ?? "",
        { name, description, inputSchema: toolSpec.inputSchema },
      ]),
    );
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    return index.search(query, limit).map((hit) => byName.get(hit.name)!);
  },
};
