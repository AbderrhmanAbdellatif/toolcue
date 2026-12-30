import { withExamples, withHints, withPlainNames } from "./better.js";
import type { Wanted } from "./check.js";
import { eachLine, launch, NPX, type Server } from "./client.js";
import { known } from "./known.js";
import { hintsFor, taughtFor, type Learned } from "./learned.js";
import { Policy } from "./policy.js";
import type { Schema } from "./searches.js";

const isObject = (value: unknown): value is Schema =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A tool may have a name that every object has, such as `constructor`. */
const own = (searches: Wanted | undefined, key: string) =>
  searches && Object.hasOwn(searches, key) ? searches[key] : undefined;

type Tool = Schema & { readonly name: string };
const isTool = (value: unknown): value is Tool => isObject(value) && typeof value.name === "string";
const textIn = (tool: Tool, key: string) => (typeof tool[key] === "string" ? tool[key] : "");

/** The same line with plain letters, because `"to\\u006fls"` is the key `"tools"` too. */
const plain = (line: string) =>
  line.replace(/\\u00([2-7][\da-f])/gi, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
const UNREADABLE = "a list of tools is held back, because it cannot be read and may have some that are off";

/**
 * Stands between a client and a server, and changes only what the server says about its tools. All
 * other messages pass as they are, but for calls of tools that the settings turn off. The result is
 * the exit code of the server.
 */
export async function wrap(
  name: string,
  server: Server,
  searches: Wanted,
  learned?: Learned,
): Promise<number> {
  const policy = new Policy(server);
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
  if (policy.isSet) {
    const sent = eachLine(process.stdin, (line) => {
      const { on, back } = policy.filter(line);
      if (on !== "") child.stdin!.write(`${on}\n`);
      if (back !== "") process.stdout.write(`${back}\n`);
    });
    // It breaks off if the server stops first.
    void sent.catch(() => {}).then(() => child.stdin!.end());
  } else process.stdin.pipe(child.stdin!);
  // The client is gone.
  process.stdout.on("error", () => child.kill());
  let last = "";
  const say = (text: string) => {
    if (text !== last) console.error(`toolcue: ${text}`);
    last = text;
  };
  const better = improver(name, server, searches, say, learned, policy);
  const passed = eachLine(child.stdout!, (line) => {
    const made = better(line);
    if (made !== "") process.stdout.write(`${made}\n`);
  });
  try {
    const [code] = await Promise.all([end, passed]);
    return code;
  } finally {
    process.stdin.destroy();
  }
}

/**
 * Improves the messages of a server that describe its tools: descriptions get searches as examples
 * and hints from calls that failed, and parameters lose names that some agents do not take.
 */
export function improver(
  name: string,
  server: Server,
  searches: Wanted,
  say: (text: string) => void = () => {},
  learned?: Learned,
  policy = new Policy(server),
): (line: string) => string {
  const { instructions } = server;
  let about = "";
  // A server may list its tools in pages. Also the disabled ones say which server it is.
  const seen = new Map<string, Tool>();
  const list = (listed: readonly unknown[]): unknown[] => {
    const all = listed.filter(isTool);
    for (const tool of all) seen.set(tool.name, tool);
    const popular = known(`${name} ${about}`, [...seen.keys()]);
    const definitions = [...seen.values()].map((tool) => ({
      name: tool.name,
      title: textIn(tool, "title"),
      description: textIn(tool, "description"),
    }));
    const taught = learned && taughtFor(learned, name || about, definitions);
    const hints = hintsFor(learned, name || about, definitions, popular);
    const tools = all.filter((tool) => policy.allows(tool));
    const textsOf = (tool: Tool) =>
      own(searches, tool.name) ??
      own(searches, `${name}/${tool.name}`) ?? [
        ...(own(taught, tool.name) ?? []),
        ...(own(popular?.searches, tool.name) ?? []),
      ];
    const hintsOf = (tool: Tool) => own(hints, tool.name) ?? [];
    const having = tools.filter((tool) => textsOf(tool).length > 0).length;
    const hinted = tools.filter((tool) => hintsOf(tool).length > 0).length;
    const what: string[] = [];
    if (having > 0) {
      const from = popular === undefined ? "" : ` (${popular.server})`;
      const words = tools.filter((tool) => own(taught, tool.name) !== undefined).length;
      const past = words === 0 ? "" : `, ${words} of them words from your past sessions`;
      what.push(`${having} of ${tools.length} tools have examples${from}${past}`);
    }
    if (hinted > 0) {
      what.push(`${hinted} of ${tools.length} tools have hints from calls that failed`);
    }
    if (what.length > 0) say(what.join(". "));
    else if (tools.length > 0) {
      say(
        `there are no examples for these tools. "${NPX} learn" takes words from your past sessions, and "${NPX} check" helps to write some`,
      );
    }
    return tools.map((tool) => {
      const texts = textsOf(tool);
      const text = textIn(tool, "description");
      const better = withExamples(withHints(text, hintsOf(tool)), texts);
      return {
        ...tool,
        ...(better !== text && { description: better }),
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
    const text = plain(line);
    if (!text.includes('"tools"') && !text.includes('"capabilities"')) return line;
    let id: unknown;
    try {
      const own: unknown = JSON.parse(line);
      id = isObject(own) ? own.id : undefined;
      const better = Array.isArray(own) ? own.map(message) : message(own);
      return better === own ? line : JSON.stringify(better);
    } catch {
      // It is no JSON, or lists in lists that go deeper than `JSON.stringify` does.
      if (!policy.isSet || !/^\s*[[{]/.test(line)) return line;
      say(UNREADABLE);
      if (id === undefined) return "";
      return JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message: UNREADABLE } });
    }
  };
}
