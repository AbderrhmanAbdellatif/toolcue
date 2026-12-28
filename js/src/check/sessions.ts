/**
 * What agents did, from the files that they keep of their sessions: what they searched for, what
 * they said, and which tools of MCP servers they called then. The formats are those of Claude Code,
 * Codex and Pi, December 2026.
 */
import { createReadStream, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { prose, stem } from "../text.js";
import { eachLine } from "./client.js";
import type { Where } from "./hosts.js";

type Raw = Readonly<Record<string, unknown>>;

/** What the agent said belongs to its calls until the next answer. */
export type Step =
  | { readonly kind: "search"; readonly id: unknown; readonly text: string }
  | { readonly kind: "found"; readonly id: unknown; readonly tools: readonly string[] }
  | { readonly kind: "said"; readonly text: string }
  | { readonly kind: "call"; readonly id: unknown; readonly tools: readonly string[] }
  | { readonly kind: "answer" };

/** A text that the agent wrote when it needed this tool. */
export interface Lesson {
  readonly tool: string;
  readonly text: string;
  readonly from: "search" | "said";
}

export interface Session {
  readonly lessons: readonly Lesson[];
  /** All tools of MCP servers that the session names. */
  readonly tools: ReadonlySet<string>;
  readonly calls: number;
  /** Searches that showed tools of MCP servers or nothing. */
  readonly searches: number;
  /** Searches that showed a tool that the agent then called. */
  readonly answered: number;
}

const isObject = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const objects = (value: unknown): readonly Raw[] =>
  Array.isArray(value) ? value.filter(isObject) : [];
const text = (value: unknown) => (typeof value === "string" ? value : "");
const isMcp = (name: string) => name.startsWith("mcp__");

/** A longer line has a file or a picture in it, and no search. */
const LONG = 1_000_000;

/** The tools that a script calls, as in `tools.mcp__github__create_issue({ title })`. */
const inScript = (input: unknown) =>
  [...(JSON.stringify(input) ?? "").matchAll(/\btools(?:\.|\[\W{1,3})(mcp__[\w-]+)/g)].map(
    ([, name]) => name!,
  );

/** Codex and Pi run scripts with these tools. Other tools only write names, as into a file. */
const SCRIPTS = new Set(["exec", "codemode"]);

function call(id: unknown, name: string, input: unknown): Step {
  const tools = isMcp(name) ? [name] : SCRIPTS.has(name) ? inScript(input) : [];
  return { kind: "call", id, tools };
}

/** The tools that an answer lists, as references or as definitions in a text. */
function listed(content: unknown): string[] {
  if (typeof content === "string") {
    return [...content.matchAll(/"name":\s*"([\w-]+)"/g)].map(([, name]) => name!);
  }
  return objects(content).flatMap((part) =>
    part.type === "tool_reference" ? [text(part.tool_name)] : listed(part.text),
  );
}

function claudeCode({ type, message }: Raw): Step[] {
  const parts = isObject(message) ? objects(message.content) : [];
  if (type === "user") {
    const found = parts.map(({ tool_use_id, content }): Step => {
      return { kind: "found", id: tool_use_id, tools: listed(content) };
    });
    return [...found, { kind: "answer" }];
  }
  if (type !== "assistant") return [];
  return parts.flatMap((part): Step[] => {
    if (part.type === "text") return [{ kind: "said", text: text(part.text) }];
    if (part.type !== "tool_use") return [];
    const { id, input } = part;
    if (part.name !== "ToolSearch") return [call(id, text(part.name), input)];
    const query = text(isObject(input) ? input.query : "");
    // With "select:", it takes tools by name.
    return query.startsWith("select:") ? [] : [{ kind: "search", id, text: query }];
  });
}

function codex({ type, payload }: Raw): Step[] {
  if (type !== "response_item" || !isObject(payload)) return [];
  const { call_id: id } = payload;
  switch (payload.type) {
    case "message": {
      if (payload.role !== "assistant") return [{ kind: "answer" }];
      const parts = objects(payload.content).map((part) => text(part.text));
      return [{ kind: "said", text: parts.join("\n") }];
    }
    case "tool_search_call": {
      const { arguments: given } = payload;
      return [{ kind: "search", id, text: text(isObject(given) ? given.query : "") }];
    }
    case "tool_search_output": {
      const tools = objects(payload.tools).flatMap(({ name, tools: inner }) =>
        inner === undefined ? [text(name)] : objects(inner).map((tool) => `${name}__${tool.name}`),
      );
      return [{ kind: "found", id, tools }];
    }
    case "function_call": {
      const { name, namespace } = payload;
      const full = namespace ? `${namespace}__${name}` : text(name);
      return [call(id, full, payload.arguments)];
    }
    case "custom_tool_call":
      return [call(id, text(payload.name), payload.input)];
    case "function_call_output":
    case "custom_tool_call_output":
      return [{ kind: "answer" }];
    default:
      return [];
  }
}

function pi({ type, message }: Raw): Step[] {
  if (type !== "message" || !isObject(message)) return [];
  if (message.role === "toolResult") {
    const { details, toolCallId: id } = message;
    const loaded = isObject(details) && Array.isArray(details.loaded) ? details.loaded : [];
    return [{ kind: "found", id, tools: loaded.map(String) }, { kind: "answer" }];
  }
  if (message.role !== "assistant") return [{ kind: "answer" }];
  return objects(message.content).flatMap((part): Step[] => {
    if (part.type === "text") return [{ kind: "said", text: text(part.text) }];
    if (part.type !== "toolCall") return [];
    const { id, arguments: input } = part;
    if (part.name !== "tool_search") return [call(id, text(part.name), input)];
    return [{ kind: "search", id, text: text(isObject(input) ? input.query : "") }];
  });
}

export interface Source {
  readonly title: string;
  readonly folders: (where: Where) => readonly string[];
  readonly steps: (line: Raw) => Step[];
}

/** Where each agent keeps its sessions, and how to read a line of them. */
export const SOURCES = {
  "claude-code": {
    title: "Claude Code",
    folders: ({ env, home }) => [join(env.CLAUDE_CONFIG_DIR ?? join(home, ".claude"), "projects")],
    steps: claudeCode,
  },
  codex: {
    title: "Codex",
    folders: ({ env, home }) =>
      ["sessions", "archived_sessions"].map((name) =>
        join(env.CODEX_HOME ?? join(home, ".codex"), name),
      ),
    steps: codex,
  },
  pi: {
    title: "Pi",
    folders: ({ env, home }) => [
      join(env.PI_CODING_AGENT_DIR ?? join(home, ".pi", "agent"), "sessions"),
    ],
    steps: pi,
  },
} satisfies Record<string, Source>;

/** The session files of a folder that changed since then. */
export function filesIn(folder: string, since: number): string[] {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return filesIn(path, since);
    if (!entry.isFile() || !entry.name.endsWith(".jsonl")) return [];
    // An agent may be deleting its old sessions right now.
    const changed = statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    return changed >= since ? [path] : [];
  });
}

interface Asked {
  readonly id: unknown;
  readonly text: string;
  /** The search before it, if this one asks the same in other words. */
  readonly before: Asked | undefined;
  shown: readonly string[];
  /** The tools that it showed and that were called then. */
  readonly meant: Set<string>;
}

/** Two searches that share so many of their words ask for the same. */
const SAME = 0.4;

function isSame(one: string, other: string): boolean {
  const [a, b] = [one, other].map((text) => new Set(prose(text).map(stem))) as [
    Set<string>,
    Set<string>,
  ];
  const shared = [...a].filter((word) => b.has(word)).length;
  return shared > 0 && shared >= SAME * (a.size + b.size - shared);
}

/**
 * Finds out what the texts of an agent meant. A search meant a tool that it showed and that was
 * called next, and so did the searches before it that asked the same in other words and did not show
 * the tool. What the agent said right before a call meant the tool of that call, if it was the only
 * one.
 */
export class Reader {
  readonly #lessons: Lesson[] = [];
  readonly #tools = new Set<string>();
  readonly #searches: Asked[] = [];
  /** The last search, if nothing was called since. */
  #last: Asked | undefined;
  #calls = 0;
  #said = "";
  #called = new Set<string>();

  /** Steps that are not new only say what the next ones mean. */
  read(step: Step, isNew = true): void {
    if (step.kind === "call") return this.#call(step.tools, isNew);
    if (step.kind === "found") {
      const search = this.#searches.findLast(({ id }) => id === step.id);
      if (search === undefined) return;
      search.shown = step.tools;
      for (const tool of step.tools.filter(isMcp)) this.#tools.add(tool);
      return;
    }
    this.#close();
    if (step.kind === "said") this.#said = step.text;
    if (step.kind === "search" && isNew) {
      const { id, text } = step;
      const before = this.#last && isSame(this.#last.text, text) ? this.#last : undefined;
      this.#last = { id, text, before, shown: [], meant: new Set() };
      this.#searches.push(this.#last);
    }
  }

  end(): Session {
    this.#close();
    // Agents also search for tools of their own.
    const searches = this.#searches.filter(({ shown }) => shown.length === 0 || shown.some(isMcp));
    return {
      lessons: this.#lessons,
      tools: this.#tools,
      calls: this.#calls,
      searches: searches.length,
      answered: searches.filter(({ meant }) => meant.size > 0).length,
    };
  }

  #call(tools: readonly string[], isNew: boolean): void {
    for (const tool of tools) {
      this.#tools.add(tool);
      if (!isNew) continue;
      this.#calls++;
      this.#called.add(tool);
      const search = this.#searches.findLast(({ shown }) => shown.includes(tool));
      if (search === undefined || search.meant.has(tool)) continue;
      search.meant.add(tool);
      this.#lessons.push({ tool, text: search.text, from: "search" });
      for (let one = search.before; one?.meant.size === 0; one = one.before) {
        if (!one.shown.includes(tool)) this.#lessons.push({ tool, text: one.text, from: "search" });
      }
    }
    if (tools.length > 0) this.#last = undefined;
  }

  #close(): void {
    const [tool, ...others] = this.#called;
    if (this.#said !== "" && tool !== undefined && others.length === 0) {
      this.#lessons.push({ tool, text: this.#said, from: "said" });
    }
    this.#said = "";
    this.#called = new Set();
  }
}

/** Two times, as in the files: what is after the first and not after the second is new. */
export type Span = readonly [since: string, until: string];

/** Reads what is new in a file. A session that was continued elsewhere may be in several. */
export async function readSession(
  file: string,
  { steps }: Source,
  [since, until]: Span,
  seen: Set<string>,
): Promise<Session> {
  const reader = new Reader();
  await eachLine(createReadStream(file), (line) => {
    if (line.length > LONG) return reader.read({ kind: "answer" });
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return;
    }
    if (!isObject(value)) return;
    const time = text(value.timestamp);
    const isNew = time > since && time <= until;
    for (const step of steps(value)) {
      const id = step.kind === "call" || step.kind === "search" ? step.id : undefined;
      if (typeof id === "string") {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      reader.read(step, isNew);
    }
  });
  return reader.end();
}
