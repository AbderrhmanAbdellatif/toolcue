import { readdirSync, readFileSync } from "node:fs";
import type { Wanted } from "./check.js";
import type { Definition } from "./searches.js";

/** What toolcue knows about a popular server. */
export interface Known {
  readonly server: string;
  /** What agents may search for to find its tools. */
  readonly searches: Wanted;
  /** Calls of its tools that agents make although they always fail, and what to do instead. */
  readonly hints?: Readonly<Record<string, Readonly<Record<string, string>>>> | undefined;
}

const FOLDER = new URL("../../data/searches/", import.meta.url);
/** So many equal names are no chance, also if a server shows only some of its tools. */
const ENOUGH = 5;

let servers: readonly Known[] | undefined;

function read(): readonly Known[] {
  const files = readdirSync(FOLDER).filter((file) => file.endsWith(".json"));
  return files.map((file) => {
    const { searches, hints } = JSON.parse(readFileSync(new URL(file, FOLDER), "utf8"));
    return { server: file.slice(0, -".json".length), searches, hints };
  });
}

/** A name of one word, such as "search", can belong to any server. */
const isTelling = (name: string) => /[^\p{L}\p{N}]|\p{Ll}\p{Lu}/u.test(name);

/** Recognizes a server by the names of its tools, or by its own name if these say little. */
export function known(name: string, tools: readonly string[]): Known | undefined {
  servers ??= read();
  const fitting = servers.flatMap((one) => {
    const shared = tools.filter((tool) => Object.hasOwn(one.searches, tool));
    const enough = Math.min(ENOUGH, Math.ceil(Object.keys(one.searches).length / 2));
    const isIt =
      shared.filter(isTelling).length >= enough || name.toLowerCase().includes(one.server);
    return isIt && shared.length > 0 && 2 * shared.length >= tools.length ? [{ one, shared }] : [];
  });
  return fitting.sort((a, b) => b.shared.length - a.shared.length)[0]?.one;
}

/** Searches for the tools that have none in a file. */
export function more(tools: readonly Definition[], own: Wanted): readonly Known[] {
  const names = new Map<string, string[]>();
  for (const { server, name } of tools) names.set(server, [...(names.get(server) ?? []), name]);
  return [...names].flatMap(([server, tools]) => {
    const found = known(server, tools);
    if (found === undefined) return [];
    const full = (tool: string) => (server ? `${server}/${tool}` : tool);
    const open = tools.filter(
      (tool) => !(tool in own) && !(full(tool) in own) && Object.hasOwn(found.searches, tool),
    );
    const searches = Object.fromEntries(open.map((tool) => [full(tool), found.searches[tool]!]));
    return open.length > 0 ? [{ server: found.server, searches }] : [];
  });
}
