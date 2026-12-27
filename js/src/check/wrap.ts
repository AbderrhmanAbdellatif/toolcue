import { withExamples, withPlainNames } from "./better.js";
import type { Wanted } from "./check.js";
import { eachLine, launch, NPX, type Server } from "./client.js";
import { known } from "./known.js";
import type { Schema } from "./searches.js";

const isObject = (value: unknown): value is Schema =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A tool may have a name that every object has, such as `constructor`. */
const own = (searches: Wanted | undefined, key: string) =>
  searches && Object.hasOwn(searches, key) ? searches[key] : undefined;

type Tool = Schema & { readonly name: string };
const isTool = (value: unknown): value is Tool => isObject(value) && typeof value.name === "string";

/**
 * Stands between a client and a server, and changes only what the server says about its tools. All
 * other messages pass as they are. The result is the exit code of the server.
 */
export async function wrap(name: string, server: Server, searches: Wanted): Promise<number> {
  // The client gave these variables for the server, and its signals are for the server too.
  const env = { ...(process.env as Record<string, string>), ...server.env };
  const child = launch({ ...server, env }, { stderr: "inherit" });
  const end = new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => resolve(code ?? 1));
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => child.kill(signal));
  }
  process.stdin.pipe(child.stdin!);
  // The client is gone.
  process.stdout.on("error", () => child.kill());
  let last = "";
  const say = (text: string) => {
    if (text !== last) console.error(`toolcue: ${text}`);
    last = text;
  };
  const better = improver(name, server, searches, say);
  const passed = eachLine(child.stdout!, (line) => void process.stdout.write(`${better(line)}\n`));
  try {
    const [code] = await Promise.all([end, passed]);
    return code;
  } finally {
    process.stdin.destroy();
  }
}

/**
 * Improves the messages of a server that describe its tools: descriptions get searches as examples,
 * and parameters lose names that some agents do not take.
 */
export function improver(
  name: string,
  { instructions, disabledTools = [] }: Server,
  searches: Wanted,
  say: (text: string) => void = () => {},
): (line: string) => string {
  let about = "";
  // A server may list its tools in pages. Also the disabled ones say which server it is.
  const names = new Set<string>();
  const list = (listed: readonly unknown[]): unknown[] => {
    const all = listed.filter(isTool);
    for (const tool of all) names.add(tool.name);
    const popular = known(`${name} ${about}`, [...names]);
    const tools = all.filter((tool) => !disabledTools.includes(tool.name));
    const textsOf = (tool: Tool) =>
      own(searches, tool.name) ??
      own(searches, `${name}/${tool.name}`) ??
      own(popular?.searches, tool.name) ??
      [];
    const having = tools.filter((tool) => textsOf(tool).length > 0).length;
    if (having > 0) {
      const from = popular === undefined ? "" : ` (${popular.server})`;
      say(`${having} of ${tools.length} tools have examples${from}`);
    } else if (tools.length > 0) {
      say(`there are no examples for these tools. "${NPX} check" helps to write some`);
    }
    return tools.map((tool) => {
      const texts = textsOf(tool);
      const description = typeof tool.description === "string" ? tool.description : "";
      return {
        ...tool,
        ...(texts.length > 0 && { description: withExamples(description, texts) }),
        ...("inputSchema" in tool && { inputSchema: withPlainNames(tool.inputSchema) }),
      };
    });
  };
  const message = (own: unknown): unknown => {
    if (!isObject(own) || !isObject(own.result)) return own;
    const { result } = own;
    if (Array.isArray(result.tools)) {
      return { ...own, result: { ...result, tools: list(result.tools) } };
    }
    if (!isObject(result.capabilities)) return own;
    // The answer to `initialize` or `server/discover`.
    const meta = isObject(result._meta) ? result._meta : {};
    const info = result.serverInfo ?? meta["io.modelcontextprotocol/serverInfo"];
    about = isObject(info) ? String(info.name) : "";
    return instructions === undefined ? own : { ...own, result: { ...result, instructions } };
  };
  return (line) => {
    if (!line.includes('"tools"') && !line.includes('"capabilities"')) return line;
    try {
      const own: unknown = JSON.parse(line);
      const better = Array.isArray(own) ? own.map(message) : message(own);
      return better === own ? line : JSON.stringify(better);
    } catch {
      return line;
    }
  };
}
