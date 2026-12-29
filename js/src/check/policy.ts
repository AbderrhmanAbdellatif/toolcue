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

/** Which tools of a server an agent can see and call. */
export class Policy {
  readonly #on: readonly string[] | null;
  readonly #off: readonly string[];
  readonly #readOnly: boolean;
  /** The tools of the last lists that say that they change nothing. */
  readonly #reading = new Set<string>();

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
    if (reads) this.#reading.add(tool.name);
    else this.#reading.delete(tool.name);
    return this.#mayCall(tool.name);
  }

  /**
   * Holds back the calls of tools that are off. Gives what goes on to the server, and the answers
   * for the client. A tool that nobody has listed yet is no tool that changes nothing.
   */
  filter(line: string): { readonly on: string; readonly back: string } {
    let sent: unknown;
    try {
      sent = JSON.parse(line);
    } catch {
      return { on: line, back: "" };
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

  #mayCall(name: string): boolean {
    if (this.#readOnly && !this.#reading.has(name)) return false;
    const on = this.#on === null || this.#on.some((pattern) => fits(pattern, name));
    return on && !this.#off.some((pattern) => fits(pattern, name));
  }
}
