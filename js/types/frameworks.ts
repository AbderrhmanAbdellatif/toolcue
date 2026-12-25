// Only compiled: the integrations have to fit the types of the frameworks.
import type { Agent } from "@strands-agents/sdk";
import { Offload } from "@strands-agents/sdk/context-manager";
import { toolSearch, type generateText } from "ai";
import { lessons } from "toolcue";
import { createSearch, search } from "toolcue/ai";
import { createSearchStrategy, searchStrategy } from "toolcue/strands";

toolSearch({ search });
Offload.defer("toolSpecs", { search: "client", searchStrategy });

const own = createSearch();
const strategy = createSearchStrategy();
toolSearch({ search: own });
Offload.defer("toolSpecs", { search: "client", searchStrategy: strategy });

type Result = Awaited<ReturnType<typeof generateText>>;

export function learn({ responseMessages }: Result, agent: Agent): void {
  for (const [request, name] of lessons(responseMessages, "search")) own.learn(request, name);
  for (const pair of lessons(agent.messages, "search_tools")) strategy.learn(...pair);
}
