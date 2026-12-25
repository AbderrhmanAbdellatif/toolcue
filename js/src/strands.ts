import { Learner } from "./learner.js";

/** What is read of a Strands tool. Only the tools of an MCP server have a client. */
interface Tool {
  readonly name: string;
  readonly description: string;
  readonly toolSpec: { readonly inputSchema?: unknown };
  readonly mcpClient?: { readonly serverVersion?: { readonly name: string } | undefined };
}

/** What `Offload.defer` calls with a search of the model. */
interface SearchStrategy {
  search<T extends Tool>(options: {
    readonly query: string;
    readonly tools: readonly T[];
    readonly limit: number;
  }): Promise<T[]>;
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
export const searchStrategy: SearchStrategy = strategyWith(new Learner());

/**
 * A `searchStrategy` that can learn.
 *
 * Give `learn` what `lessons` finds in the messages of an agent, and later searches get better:
 *
 * ```ts
 * const searchStrategy = createSearchStrategy();
 * const defer = Offload.defer("toolSpecs", { search: "client", searchStrategy });
 * const agent = new Agent({ tools, contextManager: { strategies: [defer] } });
 *
 * await agent.invoke("Lunch with Anna at noon");
 * for (const [request, name] of lessons(agent.messages, "search_tools")) {
 *   searchStrategy.learn(request, name);
 * }
 * ```
 */
export function createSearchStrategy(): SearchStrategy & Pick<Learner, "learn"> {
  const learner = new Learner();
  const learn = (request: string, name: string) => learner.learn(request, name);
  return { ...strategyWith(learner), learn };
}

function strategyWith(learner: Learner): SearchStrategy {
  return {
    async search({ query, tools, limit }) {
      const index = learner.indexOf(
        tools.map(({ name, description, toolSpec, mcpClient }) => [
          mcpClient?.serverVersion?.name ?? "",
          { name, description, inputSchema: toolSpec.inputSchema },
        ]),
      );
      const byName = new Map(tools.map((tool) => [tool.name, tool]));
      return index.searchAll(query, limit).map((hit) => byName.get(hit.name)!);
    },
  };
}
