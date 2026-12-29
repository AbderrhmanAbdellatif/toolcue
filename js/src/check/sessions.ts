/**
 * What agents did, from the files that they keep of their sessions: what they searched for, what
 * they said, which tools of MCP servers they called then, and which of the calls failed. The formats
 * are those of Claude Code, Codex and Pi, December 2026.
 */
import { createReadStream, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { prose, stem } from "../text.js";
import { eachLine } from "./client.js";
import type { Where } from "./hosts.js";
import { formOf, pathsIn, repairOf, type Call } from "./mistakes.js";

type Raw = Readonly<Record<string, unknown>>;

/** What the agent said belongs to its calls until the next answer. */
export type Step =
  | { readonly kind: "search"; readonly id: unknown; readonly text: string }
  | { readonly kind: "found"; readonly id: unknown; readonly tools: readonly string[] }
  | { readonly kind: "said"; readonly text: string }
  | {
      readonly kind: "call";
      readonly id: unknown;
      readonly tools: readonly string[];
      /** The arguments, if they can be read. */
      readonly input?: unknown;
    }
  | {
      readonly kind: "result";
      readonly id: unknown;
      /** Whether the server or the agent says that the call failed. */
      readonly error: boolean;
      readonly text: string;
    }
  | {
      readonly kind: "answer";
      /** Whether it is too long to be read. */
      readonly long?: boolean;
    };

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
  /** The calls of each tool whose arguments and end are known, also those that are not new. */
  readonly made: ReadonlyMap<string, readonly Call[]>;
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
  if (isMcp(name)) return { kind: "call", id, tools: [name], input };
  return { kind: "call", id, tools: SCRIPTS.has(name) ? inScript(input) : [] };
}

const plainText = (content: unknown): string =>
  typeof content === "string"
    ? content
    : objects(content)
        .map((part) => text(part.text))
        .join("\n");

const result = (id: unknown, content: unknown, error: boolean): Step => ({
  kind: "result",
  id,
  error,
  text: plainText(content),
});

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
    const found = parts.flatMap(({ tool_use_id: id, content, is_error }): Step[] => [
      { kind: "found", id, tools: listed(content) },
      result(id, content, is_error === true),
    ]);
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

const parsed = (json: unknown): unknown => {
  try {
    return JSON.parse(text(json));
  } catch {
    return undefined;
  }
};

/** Codex says in an event of its own whether a call failed, in one of two forms. */
function codexEvent({ type, call_id, result: own, item }: Raw): Step[] {
  const isError = (value: unknown) => isObject(value) && value.isError === true;
  if (type === "mcp_tool_call_end" && isObject(own)) {
    return [result(call_id, own.Err, own.Err !== undefined || isError(own.Ok))];
  }
  if (type !== "item_completed" || !isObject(item) || item.type !== "McpToolCall") return [];
  return [result(item.id, "", item.status === "failed" || isError(item.result))];
}

function codex({ type, payload }: Raw): Step[] {
  if (!isObject(payload)) return [];
  if (type === "event_msg") return codexEvent(payload);
  if (type !== "response_item") return [];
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
      return [call(id, full, parsed(payload.arguments))];
    }
    case "custom_tool_call":
      return [call(id, text(payload.name), payload.input)];
    case "function_call_output":
    case "custom_tool_call_output":
      return [result(id, payload.output, false), { kind: "answer" }];
    default:
      return [];
  }
}

function pi({ type, message }: Raw): Step[] {
  if (type !== "message" || !isObject(message)) return [];
  if (message.role === "toolResult") {
    const { details, toolCallId: id, content, isError } = message;
    const loaded = isObject(details) && Array.isArray(details.loaded) ? details.loaded : [];
    return [
      { kind: "found", id, tools: loaded.map(String) },
      result(id, content, isError === true),
      { kind: "answer" },
    ];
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

/** Some servers send an error as if it were a result. */
const LOOKS_FAILED = [
  /^\s*(?:#+ )?(?:(?:mcp|tool|input|validation|server|api|http|query|internal) ){0,3}(?:error|failed|failure)\b/i,
  /^\s*\{\s*"(?:status|statusCode|code)":\s*[45]\d\d\b/,
  /^\s*\{\s*"(?:object|type|status)":\s*"error"/,
  /^\s*\{\s*"errors?":\s*(?!\s|null|false|\d|""|\[\s*\]|\{\s*\})/,
  /^\s*\{\s*"(?:success|ok)":\s*false/,
  /^\s*\{\s*"isError":\s*true/,
];

/** Such errors are not about the arguments. */
const NOT_THE_CALL = new RegExp(
  `\\b(?:${[
    "the user|permission|approv\\w+|interrupted|aborted|cancell?ed|hook error",
    "unauthori[sz]ed|forbidden|bad credentials|authentica\\w+|log(?:ged)? in|sign(?:ed)? in|expired",
    "tim(?:ed?|ing) ?out|time-?out|rate limit|too many requests|quota|overloaded|try again later",
    "connection|(?:not |dis)connected|network|unavailable|fetch failed|socket hang up|bad gateway",
    "econn\\w+|enotfound|etimedout|eai_again|server error|something went wrong",
    // Claude Code says so of an answer that is too long for the model.
    "exceeds maximum allowed tokens",
  ].join("|")})\\b`,
  "i",
);
/** So much of an error counts, and so much of its start says of which kind it is. */
const ERROR = 4000;
const START = 500;

interface Made {
  readonly tool: string;
  readonly form: ReturnType<typeof formOf>;
  readonly made: number;
  answered: number;
  failed: boolean;
  /** What came back. Codex says separately whether the call failed. */
  text: string;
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
  readonly #made = new Map<unknown, Made>();
  #time = 0;
  /** The tools whose last call failed. */
  readonly #failing = new Set<string>();
  /** Whether a call since the last answer repeats one that failed. */
  #again = false;
  #said = "";
  #called = new Set<string>();

  /** Steps that are not new only say what the next ones mean. */
  read(step: Step, isNew = true): void {
    if (step.kind === "call") {
      const [tool] = step.tools;
      if (tool !== undefined && isObject(step.input)) this.#begin(step.id, tool, step.input);
      return this.#call(step.tools, isNew);
    }
    if (step.kind === "result") return this.#finish(step.id, step.error, step.text);
    if (step.kind === "found") {
      const search = this.#searches.findLast(({ id }) => id === step.id);
      if (search === undefined) return;
      search.shown = step.tools;
      for (const tool of step.tools.filter(isMcp)) this.#tools.add(tool);
      return;
    }
    if (step.kind === "answer" && step.long) this.#work();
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
    const made = new Map<string, Call[]>();
    const ended = [...this.#made.values()].filter(({ answered, failed, text }) => {
      return answered > 0 && !(failed && NOT_THE_CALL.test(text.slice(0, START)));
    });
    const worked = ended.filter(({ failed }) => !failed);
    for (const { tool, form, failed, text, answered } of ended) {
      const { places, ...own } = form;
      const calls = made.get(tool) ?? [];
      made.set(tool, calls);
      if (!failed) {
        calls.push({ ...own, failed });
        continue;
      }
      const later = worked.filter((one) => one.tool === tool && one.made > answered);
      const repair = repairOf(
        places,
        later.map(({ form }) => form.places),
      );
      calls.push({ ...own, failed, named: pathsIn(text), repair });
    }
    return {
      lessons: this.#lessons,
      tools: this.#tools,
      calls: this.#calls,
      searches: searches.length,
      answered: searches.filter(({ meant }) => meant.size > 0).length,
      made,
    };
  }

  #begin(id: unknown, tool: string, input: Raw): void {
    const form = formOf(input);
    this.#made.set(id, { tool, form, made: ++this.#time, answered: 0, failed: false, text: "" });
  }

  #finish(id: unknown, error: boolean, text: string): void {
    const call = this.#made.get(id);
    if (call === undefined) return;
    if (call.answered === 0) call.answered = ++this.#time;
    call.failed ||= error || LOOKS_FAILED.some((looks) => looks.test(text));
    if (call.failed) this.#failing.add(call.tool);
    else this.#failing.delete(call.tool);
    call.text = `${call.text} ${text.slice(0, ERROR)}`.trim();
  }

  /** No error is so long that it cannot be read, so the open calls worked. */
  #work(): void {
    for (const call of this.#made.values()) {
      if (call.answered === 0) call.answered = ++this.#time;
    }
  }

  #call(tools: readonly string[], isNew: boolean): void {
    for (const tool of tools) {
      this.#tools.add(tool);
      if (!isNew) continue;
      this.#calls++;
      this.#called.add(tool);
      this.#again ||= this.#failing.has(tool);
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
    // Before it repeats a call, an agent speaks about the error, not about what the tool is for.
    if (this.#said !== "" && tool !== undefined && others.length === 0 && !this.#again) {
      this.#lessons.push({ tool, text: this.#said, from: "said" });
    }
    this.#said = "";
    this.#called = new Set();
    this.#again = false;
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
    if (line.length > LONG) return reader.read({ kind: "answer", long: true });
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
