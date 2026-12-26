import { indexOf } from "./kept.js";
import { HOW_TO_SEARCH } from "./several.js";

/** What is read of a tool in Pi. The tools of an MCP server have a namespace. */
interface Tool {
  readonly name: string;
  readonly description?: string;
  readonly parameters: unknown;
  readonly exposure?: string;
  readonly namespace?: { readonly name: string; readonly description?: string };
}

/** What is used of the `ExtensionAPI` of Pi. */
interface Pi {
  getAllTools(): readonly Tool[];
  getActiveTools(): string[];
  setActiveTools(names: string[]): void;
  registerTool(tool: typeof definition & { execute: ReturnType<typeof searchWith> }): void;
}

const LIMIT = 5;

/** How many tools come on top because they give ids or names that the others need. */
const SUPPLIERS = 3;

/** Like the tool of Pi that it takes the place of, but for the texts and the limit. */
const definition = {
  name: "tool_search",
  label: "tool_search",
  description:
    "Finds tools that are not loaded yet, such as the tools of MCP servers, and loads the best " +
    "matches for your next call, with the tools that give the ids they need. One call can ask " +
    "for the tools of several steps.",
  promptSnippet: "Find tools that are not loaded yet, and load them",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: `${HOW_TO_SEARCH} Names of tools work too.` },
      limit: {
        type: "integer",
        minimum: 1,
        description: `Most matches to load. Default: ${LIMIT}.`,
      },
    },
    required: ["query"],
  },
  exposure: "model-only" as const,
  defaultActive: false,
  reachesTools: () => "all" as const,
};

/** Anthropic refuses the whole request when a parameter of any tool has another name. */
const PARAMETER = /^[a-zA-Z0-9_.-]{1,64}$/;

/** What a schema says under these keys is data, not a schema. */
const DATA = new Set(["const", "enum", "default", "examples"]);

function canLoad(schema: unknown): boolean {
  if (typeof schema !== "object" || schema === null) return true;
  return Object.entries(schema).every(([key, value]) =>
    key === "properties"
      ? Object.entries(value ?? {}).every(([name, own]) => PARAMETER.test(name) && canLoad(own))
      : DATA.has(key) || canLoad(value),
  );
}

interface Name {
  readonly name: string;
  readonly server: string;
}

/** Pi calls the tools of a server `mcp__server__tool`. */
const fullName = ({ server, name }: Name) => (server ? `${server}__${name}` : name);

function definitionOf({ name, description, parameters, namespace }: Tool): [string, object] {
  const inNamespace = namespace && name.startsWith(`${namespace.name}__`);
  return [
    inNamespace ? namespace.name : "",
    {
      name: inNamespace ? name.slice(namespace.name.length + 2) : name,
      description: [description, namespace?.description].join("\n"),
      inputSchema: parameters,
    },
  ];
}

const searchWith =
  (pi: Pi) =>
  async (_call: string, { query, limit = LIMIT }: { query: string; limit?: number }) => {
    const active = pi.getActiveTools();
    const tools = pi
      .getAllTools()
      .filter(({ exposure }) => exposure === "codemode" || exposure === "deferred");
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    const index = indexOf(tools.map(definitionOf));
    const isNew = (tool: Name) => {
      const name = fullName(tool);
      return !active.includes(name) && canLoad(byName.get(name)?.parameters);
    };
    const hits = index.searchAll(query, limit, isNew);
    const suppliers = index.suppliers(hits, tools.length).filter(isNew).slice(0, SUPPLIERS);
    const loaded = [...hits, ...suppliers].map(fullName);
    if (loaded.length > 0) pi.setActiveTools([...active, ...loaded]);

    const line = (tool: Name, about = "") => {
      const name = fullName(tool);
      const { description = "" } = byName.get(name)!;
      return `\n- ${name}${about}: ${description.trim().split("\n")[0]}`;
    };
    const lines = [
      ...hits.map((hit) => line(hit)),
      ...suppliers.map((tool) => line(tool, ` (gives ${tool.param})`)),
    ];
    const text = lines.length
      ? `Loaded for your next call:${lines.join("")}`
      : "No other tool shares a word with this search. Try other words.";
    return { content: [{ type: "text" as const, text }], details: { loaded } };
  };

/**
 * An extension for Pi that ranks the tools of `tool_search`, in place of Pi's own ranking.
 *
 * ```sh
 * pi install npm:toolcue
 * ```
 */
export default function toolcue(pi: Pi): void {
  pi.registerTool({ ...definition, execute: searchWith(pi) });
}
