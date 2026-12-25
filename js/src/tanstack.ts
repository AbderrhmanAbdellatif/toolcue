import { Learner } from "./learner.js";
import { HOW_TO_SEARCH } from "./several.js";

/** What is read of a tool of TanStack AI. */
interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema?: unknown;
  readonly outputSchema?: unknown;
}

/** What is read of a message. */
interface Message {
  readonly role: string;
  readonly content: unknown;
  readonly toolCalls?: readonly { readonly id: string; readonly function: { name: string } }[];
  readonly toolCallId?: string;
}

/** What TanStack AI passes to a middleware before each step. */
interface Config {
  readonly messages: readonly Message[];
  readonly tools: readonly { readonly name: string }[];
}

interface ToolSearch extends Pick<Learner, "learn"> {
  readonly name: string;
  onConfig(context: unknown, config: Config): { tools: any[] };
}

export interface ToolSearchOptions {
  /** How many tools a search loads. Default: 5. */
  readonly limit?: number;
  /** How many tools come on top because they give ids that the found ones need. Default: 0. */
  readonly suppliers?: number;
  /** Default: `search_tools`. */
  readonly searchToolName?: string;
  /** Tells the model how to search. Default: `HOW_TO_SEARCH`. */
  readonly howToSearch?: string;
}

/**
 * A middleware for TanStack AI that holds tools back until the model has searched for them.
 *
 * ```ts
 * import { chat } from "@tanstack/ai";
 * import { toolSearch } from "toolcue/tanstack";
 *
 * const stream = chat({ adapter, threadId, messages, middleware: [toolSearch(tools)] });
 * ```
 *
 * The model gets a tool for its searches, and from its next step on the tools that they found.
 * What was found stands in the messages, so the next request of a chat has these tools again.
 *
 * `learn` takes what `lessons` finds in the messages of a chat. For that, keep the middleware
 * for all requests.
 */
export function toolSearch(
  tools: readonly Tool[],
  {
    limit = 5,
    suppliers = 0,
    searchToolName = "search_tools",
    howToSearch = HOW_TO_SEARCH,
  }: ToolSearchOptions = {},
): ToolSearch {
  const learner = new Learner();
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const definitions = tools.map(definitionOf);
  const made = new WeakSet<object>();

  /** The search of one step. It finds what is not `there` yet. */
  const searchTool = (there: ReadonlySet<string>) => {
    const isNew = (tool: { readonly name: string }) => !there.has(tool.name);
    const tool = {
      name: searchToolName,
      description: "Finds more tools and loads them for your next step.",
      inputSchema: {
        type: "object",
        properties: { query: { type: "string", description: howToSearch } },
        required: ["query"],
      },
      execute({ query }: { readonly query: string }) {
        const index = learner.indexOf(definitions);
        const hits = index.searchAll(query, limit, isNew);
        const needed = index.suppliers(hits, suppliers, isNew);
        const loaded = [...hits, ...needed].map((hit) => hit.name);
        if (loaded.length > 0) return { loaded };
        return { loaded, note: "No other tool shares a word with this search. Try other words." };
      },
    };
    made.add(tool);
    return tool;
  };

  return {
    name: "toolcue",
    onConfig(_context, { messages, tools: before }) {
      const others = before.filter((tool) => !made.has(tool));
      const there = new Set(others.map((tool) => tool.name));
      const found = foundIn(messages, searchToolName)
        .filter((name) => !there.has(name))
        .flatMap((name) => byName.get(name) ?? []);
      for (const { name } of found) there.add(name);
      // The found tools come last, so that a prompt cache keeps what stands before them.
      return { tools: [searchTool(there), ...others, ...found] };
    },
    learn: (request, name) => learner.learn(request, name),
  };
}

/** The names of the tools that the searches of a chat loaded, or that it called, each once. */
function foundIn(messages: readonly Message[], search: string): string[] {
  const searches = new Set<string>();
  const names = messages.flatMap(({ role, content, toolCalls = [], toolCallId = "" }) => {
    for (const call of toolCalls) if (call.function.name === search) searches.add(call.id);
    if (role === "tool" && searches.has(toolCallId)) return namesIn(content);
    return toolCalls.map((call) => call.function.name);
  });
  return [...new Set(names)];
}

function namesIn(answer: unknown): string[] {
  try {
    const { loaded } = JSON.parse(String(answer)) as { readonly loaded?: unknown };
    return Array.isArray(loaded) ? loaded : [];
  } catch {
    return [];
  }
}

const definitionOf = ({ name, description, inputSchema, outputSchema }: Tool): [string, object] => [
  "",
  {
    name,
    description,
    inputSchema: jsonOf(inputSchema),
    outputSchema: jsonOf(outputSchema),
  },
];

/** The JSON Schema of a schema that Zod or another library made, if it can say so. */
function jsonOf(schema: unknown): unknown {
  const standard = (schema as Standard | undefined)?.["~standard"];
  if (!standard) return schema;
  try {
    return standard.jsonSchema?.input({ target: "draft-07" });
  } catch {
    return undefined;
  }
}

interface Standard {
  readonly "~standard"?: {
    readonly jsonSchema?: { input(options: { readonly target: string }): unknown };
  };
}
