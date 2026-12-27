/** Reads and changes the settings of agents so that all else in them stays as it was. */

/** Where a value is in a text: its first character, and the one after its last. */
export type Span = [start: number, end: number];

/**
 * The end of a text in double quotes that starts here, or -1. A pattern would run out of stack on the
 * long texts that `~/.claude.json` keeps.
 */
function quote(text: string, from: number): number {
  if (text[from] !== '"') return -1;
  for (let end = from + 1; (end = text.indexOf('"', end)) >= 0; end++) {
    let slashes = 0;
    while (text[end - 1 - slashes] === "\\") slashes++;
    if (slashes % 2 === 0) return end + 1;
  }
  return -1;
}

/** JSON with comments and last commas, as VS Code and OpenCode write it, and the place of each value. */
export function jsonc(text: string): { value: unknown; at: Map<string, Span> } {
  const at = new Map<string, Span>();
  let here = 0;
  const fail = (what: string): never => {
    throw new Error(`${what} at character ${here + 1}`);
  };
  const match = (pattern: RegExp) => {
    pattern.lastIndex = here;
    const found = pattern.exec(text);
    if (found !== null) here = pattern.lastIndex;
    return found?.[0];
  };
  const skip = () => match(/(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/y);
  const scalar = (): unknown => {
    const end = quote(text, here);
    if (end < 0) {
      const word = match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y);
      return JSON.parse(word ?? fail("no value"));
    }
    const found = text.slice(here, end);
    here = end;
    return JSON.parse(found);
  };
  const value = (path: readonly (string | number)[]): unknown => {
    skip();
    const start = here;
    let result: unknown;
    if (text[here] === "{" || text[here] === "[") {
      const object = text[here++] === "{";
      const close = object ? "}" : "]";
      const items: [string | number, unknown][] = [];
      for (skip(); text[here] !== close; skip()) {
        let key: string | number = items.length;
        if (object) {
          const name = scalar();
          if (typeof name !== "string") fail("no name");
          key = name as string;
          skip();
          if (text[here++] !== ":") fail('no ":"');
        }
        items.push([key, value([...path, key])]);
        skip();
        if (text[here] === ",") here++;
        else if (text[here] !== close) fail(`no "," or "${close}"`);
      }
      here++;
      result = object ? Object.fromEntries(items) : items.map(([, item]) => item);
    } else {
      result = scalar();
    }
    at.set(JSON.stringify(path), [start, here]);
    return result;
  };
  const all = value([]);
  skip();
  if (here < text.length) fail("more than one value");
  return { value: all, at };
}

/** Replaces each span with its text. The spans do not overlap. */
function splice(text: string, cuts: readonly [...Span, string][]): string {
  return [...cuts]
    .sort(([a], [b]) => b - a)
    .reduce((made, [start, end, own]) => made.slice(0, start) + own + made.slice(end), text);
}

/** Words before the word at this place. */
const before = ([start]: Span, words: readonly string[]): [...Span, string] => [
  start,
  start,
  `${words.join(", ")}, `,
];

/**
 * Puts words before the command of each server, and leaves all else as it is, also comments among
 * the arguments.
 */
export function rewrite(
  text: string,
  paths: readonly (readonly string[])[],
  prefix: readonly string[],
): string {
  const { at } = jsonc(text);
  const words = prefix.map((word) => JSON.stringify(word));
  return splice(
    text,
    paths.flatMap((path): [...Span, string][] => {
      const place = (...keys: (string | number)[]) => at.get(JSON.stringify([...path, ...keys]));
      const command = place("command");
      if (command === undefined) throw new Error(`no "command" at ${path.join(".")}`);
      // OpenCode has the program and its arguments in one list.
      const first = place("command", 0);
      if (first !== undefined) return [before(first, words)];
      const [program, ...rest] = words;
      const added = [...rest, text.slice(...command)];
      const list = place("args");
      if (list === undefined) return [[...command, `${program}, "args": [${added.join(", ")}]`]];
      const item = place("args", 0);
      return [
        [...command, program!],
        item === undefined ? [list[0] + 1, list[0] + 1, added.join(", ")] : before(item, added),
      ];
    }),
  );
}

/**
 * Where `command` and `args` of a server are in the config of Codex, if it is written as a table or
 * with dotted keys. Only the places are read here: what they say, Codex tells.
 */
export function tomlServer(
  text: string,
  name: string,
): { command: Span; args?: Span; first?: number; key: Span } | undefined {
  let here = 0;
  const match = (pattern: RegExp) => {
    pattern.lastIndex = here;
    const found = pattern.exec(text);
    if (found !== null) here = pattern.lastIndex;
    return found?.[0];
  };
  const fail = (): never => {
    throw new Error(`this is not TOML at character ${here + 1}`);
  };
  const blank = () => match(/(?:\s|#[^\n]*)*/y);
  const basic = () => {
    const end = quote(text, here);
    return end < 0 ? undefined : text.slice(here, (here = end));
  };
  const string = () => match(/"""(?:[^\\]|\\[\s\S])*?"""|'''[\s\S]*?'''/y) ?? basic() ?? match(/'[^'\n]*'/y);
  const key = (): string[] => {
    const parts: string[] = [];
    do {
      match(/[ \t]*/y);
      const quoted = basic() ?? match(/'[^'\n]*'/y);
      const bare = quoted === undefined ? match(/[\w-]+/y) : undefined;
      if (quoted === undefined && bare === undefined) fail();
      parts.push(
        quoted === undefined ? bare! : quoted[0] === "'" ? quoted.slice(1, -1) : JSON.parse(quoted),
      );
      match(/[ \t]*/y);
    } while (text[here] === "." && ++here > 0);
    return parts;
  };
  /** Only where a value ends matters, so the keys of inline tables are read as values. */
  const value = (): void => {
    if (string() !== undefined) return;
    if (text[here] !== "[" && text[here] !== "{") {
      if (match(/[^\s,\]}#=.]+/y) === undefined) fail();
      return;
    }
    here++;
    while (here < text.length) {
      match(/(?:[\s,=.]|#[^\n]*)*/y);
      if (text[here] === "]" || text[here] === "}") return void here++;
      value();
    }
    fail();
  };
  let table: string[] = [];
  let command: Span | undefined;
  let args: Span | undefined;
  let first: number | undefined;
  let own: Span | undefined;
  for (blank(); here < text.length; blank()) {
    if (text[here] === "[") {
      const list = text[here + 1] === "[";
      here += list ? 2 : 1;
      // An array of tables holds no server.
      table = list ? [""] : key();
      match(/[^\n]*/y);
      continue;
    }
    const from = here;
    const parts = key();
    const to = here;
    if (text[here++] !== "=") fail();
    match(/[ \t]*/y);
    const start = here;
    value();
    const [top, server, field, ...more] = [...table, ...parts];
    if (top === "mcp_servers" && server === name && more.length === 0) {
      if (field === "command") [command, own] = [[start, here], [from, to]];
      if (field === "args") {
        args = [start, here];
        const gap = /(?:\s|#[^\n]*)*/y;
        gap.lastIndex = start + 1;
        gap.exec(text);
        first = text[gap.lastIndex] === "]" ? undefined : gap.lastIndex;
      }
    }
    match(/[^\n]*/y);
  }
  return command && { command, args, first, key: own! };
}

/** Puts words before the command of one server in the config of Codex, if it has its place there. */
export function rewriteToml(text: string, name: string, prefix: readonly string[]) {
  const found = tomlServer(text, name);
  if (found === undefined) return undefined;
  const [program, ...rest] = prefix.map((word) => JSON.stringify(word));
  const added = [...rest, text.slice(...found.command)];
  const cuts: [...Span, string][] = [[...found.command, program!]];
  if (found.first !== undefined) cuts.push(before([found.first, found.first], added));
  else if (found.args !== undefined) {
    cuts.push([found.args[0] + 1, found.args[0] + 1, added.join(", ")]);
  } else {
    // After the line of the command, with the same start of the key.
    let end = text.indexOf("\n", found.command[1]);
    if (end < 0) end = text.length;
    const windows = text[end - 1] === "\r";
    if (windows) end--;
    const key = text.slice(...found.key).trimEnd().replace(/command(["']?)$/, "args$1");
    cuts.push([end, end, `${windows ? "\r\n" : "\n"}${key} = [${added.join(", ")}]`]);
  }
  return splice(text, cuts);
}
