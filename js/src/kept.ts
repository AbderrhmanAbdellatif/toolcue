import { Index } from "./index.js";

/** Tools, each with its server. */
export type Tools = readonly (readonly [server: string, tool: object])[];

/**
 * How many indexes are always kept, for agents and users with different tools. More of them are kept
 * while they have at most this many tools together. A short list counts like one of `SHORT` tools,
 * because looking through thousands of them takes longer than a new index.
 */
const KEPT = 8;
const KEPT_TOOLS = 20_000;
const SHORT = 100;

/** An index of a list of tools. */
export class Kept {
  readonly index = new Index();
  readonly tools: Tools;
  /** The servers that have a tool of a name. */
  readonly #servers = new Map<string, string[]>();

  constructor(tools: Tools) {
    this.tools = copyOf(tools);
    for (const [server, tool] of tools) {
      this.index.add(tool, server);
      const { name } = tool as { readonly name: string };
      this.#servers.set(name, [...(this.#servers.get(name) ?? []), server]);
    }
  }

  learn(request: string, name: string): void {
    for (const server of this.#servers.get(name) ?? []) this.index.learn(request, name, server);
  }
}

/** The indexes of the last lists of tools. Making one takes longer than hundreds of searches. */
export class Shelf {
  readonly kept: Kept[] = [];
  /** Where two lists were not the same the last time. The next ones often differ there too. */
  #differAt = 0;

  constructor(readonly onNew: (kept: Kept) => void = () => {}) {}

  /**
   * The index of these tools.
   *
   * To compare them with those of the last search is much faster than to read them all again.
   */
  indexOf(tools: Tools): Index {
    const at = this.kept.findIndex((kept) => this.#isSame(tools, kept.tools));
    let [kept] = at < 0 ? [] : this.kept.splice(at, 1);
    if (!kept) {
      kept = new Kept(tools);
      this.onNew(kept);
    }
    this.kept.unshift(kept);
    let all = 0;
    const last = this.kept.findIndex(
      ({ tools }, at) => (all += Math.max(tools.length, SHORT)) > KEPT_TOOLS && at >= KEPT,
    );
    if (last >= 0) this.kept.length = last;
    return kept.index;
  }

  #isSame(tools: Tools, kept: Tools): boolean {
    if (tools.length !== kept.length || !isSame(tools[this.#differAt], kept[this.#differAt]))
      return false;
    const at = tools.findIndex((tool, at) => !isSame(tool, kept[at]));
    if (at >= 0) this.#differAt = at;
    return at < 0;
  }
}

const shared = new Shelf();

/** An index of tools for every integration that has learned nothing. */
export const indexOf = (tools: Tools): Index => shared.indexOf(tools);

type Plain = Readonly<Record<string, unknown>>;

function isPlain(value: unknown): value is Plain {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** A copy, so that a change inside of a schema makes a difference. */
function copyOf<T>(value: T): T;
function copyOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copyOf);
  if (!isPlain(value)) return value;
  const copy: Record<string, unknown> = {};
  for (const key in value) copy[key] = copyOf(value[key]);
  return copy;
}

/** Whether a value is what it was when this copy was made. */
function isSame(value: unknown, copy: unknown): boolean {
  if (value === copy) return true;
  if (typeof value !== "object" || typeof copy !== "object" || !value || !copy) return false;
  if (Array.isArray(value)) {
    if (!Array.isArray(copy) || value.length !== copy.length) return false;
    for (let at = 0; at < value.length; at++) if (!isSame(value[at], copy[at])) return false;
    return true;
  }
  if (!isPlain(value)) return false;
  let more = 0;
  for (const key in value) {
    if (!isSame(value[key], (copy as Plain)[key])) return false;
    more++;
  }
  for (const _ in copy) more--;
  return more === 0;
}
