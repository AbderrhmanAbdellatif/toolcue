import { readFileSync } from "node:fs";
import type { Wanted } from "./check.js";
import type { Listing, Server } from "./client.js";
import { Policy } from "./policy.js";
import type { Definition, Schema } from "./searches.js";

/** What a file for the check holds. It can also be the file of a client, or an answer to `tools/list`. */
export interface Setup {
  /** Where it was read from. Without one, the user named a server and has no file yet. */
  readonly file?: string;
  readonly servers: Readonly<Record<string, Server>>;
  readonly tools: readonly Definition[];
  readonly searches: Wanted;
}

/** A tool of a server that was started, with what the server says about its effects. */
export type Found = Definition & { readonly annotations: unknown };

const isObject = (value: unknown): value is Schema =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const textIn = (value: unknown, key: string) =>
  isObject(value) && typeof value[key] === "string" ? (value[key] as string) : "";

/** `${NAME}`, `${env:NAME}` or `${NAME:-default}`, as clients write environment variables. */
const VARIABLE = /\$\{(?:env:)?(\w+)(?::-([^}]*))?\}/g;

function filled(value: unknown): unknown {
  if (typeof value === "string") {
    return value.replace(VARIABLE, (whole, name, other) => process.env[name] ?? other ?? whole);
  }
  if (Array.isArray(value)) return value.map(filled);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, own]) => [key, filled(own)]));
}

export function definitions(server: string, { instructions, tools }: Omit<Listing, "name">) {
  return tools.map((tool, at): Found => {
    const name = textIn(tool, "name");
    if (!isObject(tool) || name === "") throw new Error(`tool ${at + 1} has no name`);
    return {
      server,
      name,
      // Only Codex searches titles, and it does not read the one in the annotations.
      title: textIn(tool, "title"),
      description: textIn(tool, "description"),
      schema: isObject(tool.inputSchema) ? tool.inputSchema : {},
      instructions,
      annotations: tool.annotations,
    };
  });
}

export function readSetup(path: string): Setup {
  let file: unknown;
  try {
    file = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new Error(`${path}: ${(error as Error).message}`);
  }
  const content = Array.isArray(file) ? { tools: file } : isObject(file) ? file : {};
  const inner = isObject(content.result) ? content.result : content;
  const servers = content.mcpServers ?? content.servers ?? {};
  const searches = content.searches ?? {};
  if (!isObject(servers)) throw new Error(`${path}: "mcpServers" is not an object`);
  if (!isObject(searches) || !Object.values(searches).every(isTexts)) {
    throw new Error(`${path}: "searches" is not an object with a list of texts for each tool`);
  }
  for (const [name, server] of Object.entries(servers)) {
    if (!textIn(server, "command") && !textIn(server, "url")) {
      throw new Error(`${path}: the server "${name}" has no "command" and no "url"`);
    }
    try {
      new Policy(server as Server);
    } catch (error) {
      throw new Error(`${path}: the server "${name}": ${(error as Error).message}`);
    }
  }
  const on = Object.entries(servers).filter(([, server]) => (server as Schema).disabled !== true);
  const tools = Array.isArray(inner.tools) ? inner.tools : [];
  if (on.length === 0 && tools.length === 0) {
    throw new Error(`${path}: there are no "mcpServers" and no "tools"`);
  }
  return {
    file: path,
    servers: filled(Object.fromEntries(on)) as Setup["servers"],
    tools: definitions(textIn(content, "server"), {
      instructions: textIn(content, "instructions"),
      tools,
    }),
    searches: searches as Wanted,
  };
}

const isTexts = (value: unknown) =>
  Array.isArray(value) && value.every((one) => typeof one === "string" && one.trim() !== "");

/** The tools of 69 public MCP servers. `data/README.md` says where they come from. */
export function publicTools(): Definition[] {
  const file = readFileSync(new URL("../../data/servers.json", import.meta.url), "utf8");
  const servers: Record<string, Record<string, [string, Schema]>> = JSON.parse(file);
  return Object.entries(servers).flatMap(([server, tools]) =>
    Object.entries(tools).map(([name, [description, schema]]) => ({
      server,
      name,
      title: "",
      description,
      schema,
      instructions: "",
    })),
  );
}
