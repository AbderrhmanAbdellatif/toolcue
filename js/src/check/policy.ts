import type { Server } from "./client.js";
import type { Schema } from "./searches.js";

const isObject = (value: unknown): value is Schema =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether this is the name. A `*` stands for any letters.
 *
 * A regular expression could take hours for a long name that a server made for that.
 */
export function fits(pattern: string, name: string): boolean {
  const [first = "", ...parts] = pattern.split("*");
  const last = parts.pop();
  if (last === undefined) return pattern === name;
  if (first.length + last.length > name.length) return false;
  if (!name.startsWith(first) || !name.endsWith(last)) return false;
  let rest = name.slice(first.length, name.length - last.length);
  for (const part of parts) {
    const at = rest.indexOf(part);
    if (at < 0) return false;
    rest = rest.slice(at + part.length);
  }
  return true;
}

/** The names in the settings, or an error, because a slip here must not turn tools on. */
function names(server: Server, key: "enabledTools" | "disabledTools"): readonly string[] | null {
  const value: unknown = server[key] ?? null;
  if (value === null) return null;
  if (Array.isArray(value) && value.every((name) => typeof name === "string")) return value;
  throw new Error(`"${key}" is not a list of names`);
}

const PARSE_ERROR = { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } };

/** Which tools of a server an agent can see and call. */
export class Policy {
  readonly #on: readonly string[] | null;
  readonly #off: readonly string[];
  readonly #readOnly: boolean;
  /** The tools of the last lists, and whether each is on. */
  readonly #listed = new Map<string, boolean>();

  constructor(server: Server) {
    this.#on = names(server, "enabledTools");
    this.#off = names(server, "disabledTools") ?? [];
    this.#readOnly = server.readOnly ?? false;
    if (typeof this.#readOnly !== "boolean") throw new Error('"readOnly" is not true or false');
  }

  /** Whether some tools may be off. */
  get isSet(): boolean {
    return this.#on !== null || this.#off.length > 0 || this.#readOnly;
  }

  /** Whether a tool that the server lists is on. */
  allows(tool: { readonly name: string }): boolean {
    const { annotations } = tool as Schema;
    const reads = isObject(annotations) && annotations.readOnlyHint === true;
    const on = (reads || !this.#readOnly) && this.#isNamed(tool.name);
    this.#listed.set(tool.name, on);
    return on;
  }

  /**
   * Holds back the calls of tools that are off. Gives what goes on to the server, and the answers
   * for the client. What is no JSON stays here too: a server may read more than JSON, such as
   * `NaN`, and find a call in it.
   */
  filter(line: string): { readonly on: string; readonly back: string } {
    let sent: unknown;
    try {
      sent = JSON.parse(line);
    } catch {
      return { on: "", back: line.trim() === "" ? "" : JSON.stringify(PARSE_ERROR) };
    }
    const all = Array.isArray(sent) ? sent : [sent];
    const refused = all.filter((message) => {
      if (!isObject(message) || message.method !== "tools/call") return false;
      const name = isObject(message.params) ? message.params.name : undefined;
      return typeof name !== "string" || !this.#mayCall(name);
    });
    if (refused.length === 0) return { on: line, back: "" };
    const passed = all.filter((message) => !refused.includes(message));
    const answers = refused
      .filter(({ id }) => id !== undefined)
      .map(({ id, params }) => {
        const name = isObject(params) ? params.name : undefined;
        return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown tool: ${name}` } };
      });
    return {
      on: passed.length === 0 ? "" : JSON.stringify(passed),
      back: answers.map((answer) => JSON.stringify(answer)).join("\n"),
    };
  }

  /**
   * A server may know a tool by more names than it lists, so what is not in its list is off. Before
   * the first list, only the settings can say something, and not whether a tool changes nothing.
   */
  #mayCall(name: string): boolean {
    if (this.#listed.size > 0) return this.#listed.get(name) === true;
    return !this.#readOnly && this.#isNamed(name);
  }

  /** Whether the lists in the settings leave a tool with this name on. */
  #isNamed(name: string): boolean {
    const on = this.#on === null || this.#on.some((pattern) => fits(pattern, name));
    return on && !this.#off.some((pattern) => fits(pattern, name));
  }
}
