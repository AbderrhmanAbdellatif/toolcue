/**
 * `toolcue doctor` reads the MCP settings of the user's agents, says what their searches miss, and
 * with `--fix` puts `toolcue wrap` before the commands of the servers.
 */
import {
  chmodSync,
  constants,
  copyFileSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { isDeepStrictEqual } from "node:util";
import { check, type Report } from "./check.js";
import { list, NPX, VERSION, type Listing } from "./client.js";
import { jsonc, rewrite, rewriteToml } from "./edit.js";
import { definitions, readSetup } from "./files.js";
import {
  AGENTS,
  codexList,
  find,
  here,
  says,
  tilde,
  type AgentId,
  type Entry,
  type Host,
  type Where,
} from "./hosts.js";
import { known } from "./known.js";
import { hintsFor, learnedFile, readLearned, taughtFor, type Learned } from "./learned.js";
import { Policy } from "./policy.js";
import { prompt, section, type Diagnosis } from "./report.js";
import { hasPlainParameters, SEARCHES, type Definition } from "./searches.js";

export interface Options {
  readonly agent?: string | undefined;
  readonly fix: boolean;
  readonly yes: boolean;
  /** Start the servers of files in the current folder without asking. */
  readonly project: boolean;
  readonly prompt: boolean;
}

/** For `npx`, which may have to install the server first. */
const PATIENCE = 120_000;
/** The version is fixed: `wrap` sees every message, and `npx` keeps older ones under plain names. */
const WRAP = ["-y", `toolcue@${VERSION}`, "wrap", "--"];
const SECRET = "(?:key|token|secret|pass|pwd|auth|credential|cookie)";
/** Names of variables that hold secrets. Not `PWD`, the current folder. */
const SECRET_VARIABLE = /key|token|secret|passw|credential|cookie/i;

const say = (text: string) => console.log(text);
const note = (text: string) => console.error(`toolcue: ${text}`);

export function confirm(
  question: string,
  input: Readable = process.stdin,
  output: Writable = process.stderr,
): Promise<boolean> {
  const lines = createInterface({ input, output });
  return new Promise((done) => {
    lines.once("close", () => done(false));
    lines.question(`${question} [y/N] `, (answer) => {
      done(/^\s*y(es)?\s*$/i.test(answer));
      lines.close();
    });
  });
}

const interactive = () => process.stdin.isTTY === true;

/** Nothing from a file or a server may move the cursor of the terminal or hide lines. */
const clean = (text: string) =>
  text.replace(
    /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g,
    (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/**
 * The start and the end of a long text, without half a word at the cut. The patterns below would
 * take hours for an error that a server made for that, and only the two ends of an error are shown.
 */
const ends = (text: string) =>
  text.length > 1200
    ? `${text.slice(0, 500).replace(/\S*$/, "")}… ${text.slice(-700).replace(/^\S*/, "")}`
    : text;

/** Hides what may be secret, before anything about a server is printed. */
function hider(secrets: readonly string[]): (text: string) => string {
  const long = [...new Set(secrets.filter((one) => one.length >= 6))];
  long.sort((a, b) => b.length - a.length);
  return (text) =>
    long
      .reduce((made, one) => made.split(one).join("…"), text)
      .replace(new RegExp(`(--?[\\w-]*${SECRET}[\\w-]*=)[^\\s"]+`, "gi"), "$1…")
      .replace(/(bearer\s+)[^\s"]+/gi, "$1…")
      // A header as one word, such as "X-Api-Key: 1a2b3c". Words without digits are most often prose.
      .replace(new RegExp(`([\\w-]*${SECRET}[\\w-]*:\\s*)(?=[^\\s"]*\\d)[^\\s"]{6,}`, "gi"), "$1…")
      .replace(/\/\/[^/\s:@"]*:[^/\s@"]+@/g, "//…@")
      .replace(new RegExp(`([?&][\\w-]*${SECRET}[\\w-]*=)[^&\\s"]+`, "gi"), "$1…")
      .replace(/\b(sk-|gh[pousr]_|github_pat_|glpat-|xox[abprs]-|AKIA|eyJ)[\w.-]{8,}/g, "…");
}

/** Words that cannot hold a secret: flags, variables, paths, packages and short plain words. */
const PLAIN = new RegExp(
  `^(${[
    // Flags, and numbers such as ports.
    "\\d{1,5}",
    "--?",
    "--?[A-Za-z][\\w-]*",
    // Variables, and their names.
    "\\$\\{[^}]*\\}",
    "\\{(env|file):[^}]*\\}",
    "[A-Z]+(_[A-Z0-9]+)+",
    // Packages and images.
    "@[\\w.-]+/[\\w.-]+(@[\\w.^~-]+)?",
    "[A-Za-z][\\w.-]*@\\d[\\w.-]*",
    "[a-z0-9][a-z0-9.-]*(/[a-z0-9][a-z0-9_.-]*)+(:[\\w.-]+)?",
    // Paths, also from a variable.
    "(\\$\\{[^}]*\\}|\\{(env|file):[^}]*\\}|\\.{0,2}|~)?/(?!/)[^\\s=]*",
    "[A-Za-z]:[\\\\/][^=]*",
    // Short words, such as "run" or "server.js".
    "[a-z][a-z_.-]{0,30}",
  ].join("|")})$`,
);

/** A word as it can be shown, or "…" where it may hold a secret. */
function plain(word: string, previous = ""): string {
  if (new RegExp(`^--?[\\w-]*${SECRET}[\\w-]*$`, "i").test(previous)) return "…";
  const [, name, value = ""] = /^((?:--?)?[\w-]+=)(.*)$/.exec(word) ?? [];
  if (name === undefined) return PLAIN.test(word) ? word : "…";
  return `${name}${new RegExp(SECRET, "i").test(name) || !PLAIN.test(value) ? "…" : value}`;
}

/** The parts of a command that may be secret, to hide them in what the server says. */
const secretsIn = (command: readonly string[]) =>
  command.flatMap((word, at) => {
    if (plain(word, command[at - 1]) === word) return [];
    const last = word.split(/[\s=]+/).at(-1)!;
    const password = /:\/\/[^/@]*:([^@/]+)@/.exec(word)?.[1] ?? "";
    return [word, word.slice(word.indexOf("=") + 1), last, password];
  });

const quoted = (text: string) => (/[\s"]/.test(text) || text === "" ? JSON.stringify(text) : text);

/** A command of the user's own settings as one line, with "…" for all that may be secret. */
const brief = (command: readonly string[], hide: (text: string) => string) =>
  command.map((word, at) => quoted(hide(plain(word, command[at - 1])))).join(" ");

/** A command of a folder's file as one line, with as much of it as can be shown: it is to run. */
function shown(command: readonly string[], hide: (text: string) => string): string {
  const flag = new RegExp(`^--?[\\w-]*${SECRET}[\\w-]*$`, "i");
  return command
    .map((word, at) => {
      if (at > 0 && flag.test(command[at - 1]!)) return "…";
      // A long word of letters and digits only is likely a key.
      if (/^(?=.*\d)(?=.*[a-z])[\w-]{32,}$/i.test(word)) return "…";
      return quoted(hide(word));
    })
    .join(" ");
}

/** Values of the variables of the shell that are secrets. */
const shellSecrets = ({ env }: Where) =>
  Object.entries(env).flatMap(([name, value]) => (SECRET_VARIABLE.test(name) ? [value ?? ""] : []));

/** Secrets of the server, in its command and in the variables that it gets from the shell. */
const secretsOf = (entry: Entry, where: Where) => [
  ...entry.secrets,
  ...secretsIn(entry.written),
  ...shellSecrets(where),
];

/** Variables that change which code a program runs. */
const RUNS_CODE = /^(NODE_|LD_|DYLD_|PYTHON|PERL5|RUBY|GIT_|NPM_CONFIG_)|^(PATH|BASH_ENV|ENV|SHELL|IFS)$/i;

/** What to show before the programs of a folder start: all that the folder says, but no value. */
export function question(entries: readonly Entry[], where: Where): string {
  // The values that the folder sets must not hide anything, so only the secrets of the shell do.
  const hide = hider(shellSecrets(where));
  const lines = entries.map((entry) => {
    const how = entry.shared ? shown : brief;
    const what = entry.written.length > 0 ? how(entry.written, hide) : hide(entry.address ?? "");
    const files = entry.from.map((file) => tilde(file, where)).join(", ");
    const sets = entry.sets.map((name) =>
      RUNS_CODE.test(name) ? `${name} (can run other code)` : name,
    );
    const more = [
      sets.length > 0 && `sets ${sets.join(", ")}`,
      entry.reads.length > 0 && `takes ${entry.reads.join(", ")}`,
      entry.cwd !== undefined && `in ${entry.cwd}`,
      entry.envFile !== undefined && `with the variables of ${entry.envFile}`,
      !entry.shared && entry.why === "it uses files of this folder" && "uses files of this folder",
    ].filter((one) => one !== false);
    const head = `  ${entry.name}: ${what}  (${files})`;
    return [head, ...more.map((one) => `      ${one}`)].map(clean).join("\n");
  });
  return `these programs run with files of this folder:\n${[...new Set(lines)].join("\n")}`;
}

/** A command that already goes through `toolcue wrap`. */
const isWrapped = (command: readonly string[]) =>
  command.some(
    (word, at) =>
      command[at + 1] === "wrap" && /(^|[\\/])toolcue(@[\w.-]+)?$|check[\\/]cli\.js$/.test(word),
  );

type Listed = { readonly listing: Listing } | { readonly problem: string };

const startOf = (entry: Entry) => JSON.stringify(entry.server);

/** Starts each server once, however many agents have it. */
async function listAll(
  entries: readonly Entry[],
  where: Where,
): Promise<Map<string, Listed>> {
  const starts = new Map(entries.map((entry) => [startOf(entry), entry]));
  if (starts.size > 0) {
    const [servers, whose] = starts.size === 1 ? ["server", "its"] : ["servers", "their"];
    note(`starting ${starts.size} ${servers} to list ${whose} tools`);
  }
  const listed = await Promise.all(
    [...starts].map(async ([start, entry]): Promise<[string, Listed]> => {
      try {
        return [start, { listing: await list(entry.server, PATIENCE) }];
      } catch (error) {
        const hide = hider(secretsOf(entry, where));
        const said = (error as Error).message.replace(/\. Put a token in its "headers"/, "");
        const text = hide(ends(said));
        const one = clean(text.replace(/\s+/g, " ").trim());
        const end = one.length > 300 ? `${one.slice(0, 80)} … ${one.slice(-200)}` : one;
        return [start, { problem: `did not start: ${end}` }];
      }
    }),
  );
  return new Map(listed);
}

/** A server of one agent, which some files may define in the same way. */
interface Group {
  readonly label: string;
  readonly entries: readonly Entry[];
}

function groups({ entries }: Host): Group[] {
  const same = new Map<string, Entry[]>();
  for (const entry of entries) {
    const key = JSON.stringify([entry.name, entry.server]);
    same.set(key, [...(same.get(key) ?? []), entry]);
  }
  const names = [...same.values()].map(([first]) => first!.name);
  return [...same.values()].map((entries) => {
    const [{ name, file }] = entries as [Entry];
    const twice = names.indexOf(name) !== names.lastIndexOf(name);
    return { label: clean(twice ? `${name} (${file})` : name), entries };
  });
}

/** A server before the check of its agent ran. */
type Row =
  | Extract<Diagnosis, { problem: string }>
  | Omit<Extract<Diagnosis, { tools: number }>, "checked">;

interface Diagnosed {
  readonly host: Host;
  readonly servers: Diagnosis[];
  readonly report: Report | null;
  /** Servers where `wrap` would change something. */
  readonly worth: readonly Group[];
  /** Tools for which toolcue has no searches. */
  readonly open: readonly Definition[];
}

/**
 * The first versions whose `wrap` adds words of past sessions, says how calls do not fail, and holds
 * back calls of tools that are off.
 */
const SINCE = { words: "0.12.0", hints: "0.14.0", rights: "0.15.0" };
const isOlder = (version: string, than: string) =>
  version.localeCompare(than, "en", { numeric: true }) < 0;

/** The version of `toolcue` in a command that goes through `wrap`, if it has one. */
const versionIn = (command: readonly string[]) =>
  command.flatMap((word) => /(?:^|[\\/])toolcue@(\d[\w.-]*)$/.exec(word)?.[1] ?? [])[0];

/** Whether the file that a command gives to `wrap` turns off tools of the server. */
function turnsOff(command: readonly string[]): boolean {
  const [file, name] = command.slice(command.indexOf("wrap") + 1);
  if (file === undefined || file === "--") return false;
  try {
    const { servers } = readSetup(file);
    return new Policy(servers[name ?? Object.keys(servers)[0]!] ?? {}).isSet;
  } catch {
    return false; // Then `wrap` does not start either.
  }
}

function diagnose(
  host: Host,
  listed: Map<string, Listed>,
  skipped: Set<Entry>,
  learned: Learned | undefined,
): Diagnosed {
  const tools: Definition[] = [];
  const searches: Record<string, readonly string[]> = {};
  const worth: Group[] = [];
  const open: Definition[] = [];
  const rows = groups(host).map((group): Row => {
    const [entry] = group.entries as [Entry];
    const name = group.label;
    const no = entry.skip ?? (skipped.has(entry) ? entry.why : undefined);
    if (no !== undefined) {
      const how = skipped.has(entry) ? " (add --project to start it)" : "";
      return { name, problem: `not started: ${no}${how}` };
    }
    const result = listed.get(startOf(entry))!;
    if ("problem" in result) return { name, problem: result.problem };
    const { listing } = result;
    let all: Definition[];
    try {
      all = definitions(name, listing).map((tool) => ({ ...tool, name: clean(tool.name) }));
    } catch (error) {
      return { name, problem: (error as Error).message };
    }
    const searched = all.filter((tool) => entry.use(tool.name) === "search");
    const usable = all.filter((tool) => entry.use(tool.name) !== "hidden");
    tools.push(...searched);
    // As `wrap --`, which does not see the name in the settings.
    const popular = known(
      listing.name,
      all.map((tool) => tool.name),
    );
    const wrapped = isWrapped(entry.written);
    const version = versionIn(entry.written);
    const lacks = (since: string) => !wrapped || (version !== undefined && isOlder(version, since));
    const taught = learned && lacks(SINCE.words) ? taughtFor(learned, listing.name, all) : {};
    const words = searched.filter((tool) => Object.hasOwn(taught, tool.name)).length;
    // These help also where the agent shows the tool without a search.
    const helped = lacks(SINCE.hints) ? hintsFor(learned, listing.name, all, popular) : {};
    const failing = usable.map(({ name }) => name).filter((name) => Object.hasOwn(helped, name));
    const lets = wrapped && lacks(SINCE.rights) && turnsOff(entry.written);
    const outdated = wrapped && (words + failing.length > 0 || lets) ? version : undefined;
    let found = 0;
    for (const tool of searched) {
      if (popular !== undefined && Object.hasOwn(popular.searches, tool.name)) {
        searches[`${name}/${tool.name}`] = popular.searches[tool.name]!;
        found++;
      } else if (!wrapped) open.push(tool);
    }
    const odd = usable.filter(({ schema }) => !hasPlainParameters(schema)).map((tool) => tool.name);
    const finds = searched.length > 0 && found + odd.length + words > 0;
    const helps = !wrapped && (finds || failing.length > 0);
    // Without a command, there is nothing to put "wrap" before. In a plugin, an update would take it away.
    const plugin = helps && entry.plugin === true;
    const remote = helps && !plugin && entry.written.length === 0;
    if (helps && !plugin && !remote) worth.push(group);
    const direct = usable.length - searched.length;
    const past = { words, failing, lets };
    return { name, tools: usable.length, direct, wrapped, outdated, ...past, odd, remote, plugin };
  });
  const agents = host.search ? SEARCHES.filter(({ name }) => name === host.search) : SEARCHES;
  const report = tools.length > 0 ? check(tools, searches, [], agents) : null;
  const servers = rows.map((row): Diagnosis => {
    if ("problem" in row) return row;
    return { ...row, checked: report?.tools.filter(({ server }) => server === row.name) ?? [] };
  });
  return { host, servers, report, worth, open };
}

function print({ host, servers, report }: Diagnosed, where: Where): void {
  const files = [...new Set(host.entries.map(({ file }) => tilde(file, where)))];
  const [search] = SEARCHES.filter(({ name }) => name === host.search);
  const about = search
    ? `${host.title} shows the model ${search.shows} tools for a search. ${host.about}`
    : `${host.about} The numbers are the mean of ${SEARCHES.length} open searches, as a guide.`;
  const head = files.length > 0 ? `${host.title} (${files.join(", ")})` : host.title;
  const errors = host.errors.map((error) => `  could not read ${tilde(error, where)}`);
  if (servers.length === 0) say([head, ...errors].join("\n"));
  // What instructions change is known only for the search of the agent itself.
  else say([section(head, about, servers, search ? report : null), ...errors].join("\n"));
}

/** A copy of a file, which is not there yet. */
function keep(file: string): string {
  for (let at = 1; ; at++) {
    const copy = `${file}.before-toolcue${at > 1 ? `-${at}` : ""}`;
    try {
      copyFileSync(file, copy, constants.COPYFILE_EXCL);
      return copy;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

/** Writes a file all at once or not at all, also through a link, and keeps its rights. */
function save(file: string, text: string): void {
  const target = realpathSync(file);
  const next = `${target}.${process.pid}.new`;
  const { mode } = statSync(target);
  try {
    writeFileSync(next, text, { flag: "wx", mode });
    chmodSync(next, mode);
    renameSync(next, target);
  } finally {
    rmSync(next, { force: true });
  }
}

const STALE = "it changed since it was read, so nothing was changed. Run doctor again";
const PREFIX = ["npx", ...WRAP];

function writeJson(file: string, entries: readonly Entry[]): string {
  const text = readFileSync(file, "utf8");
  // The commands that the change builds on must still be there.
  const expected = jsonc(text).value;
  const at = (path: readonly string[]) =>
    path.reduce((own, key) => (own as Record<string, unknown> | undefined)?.[key], expected);
  for (const { path, shape, written } of entries) {
    const { command, args = [] } = (at(path) ?? {}) as { command?: unknown; args?: unknown[] };
    const now = shape === "opencode" ? command : [command, ...args];
    if (!isDeepStrictEqual(now, written)) throw new Error(STALE);
  }
  const made = rewrite(text, entries.map(({ path }) => path), PREFIX);
  // Only the commands may differ.
  for (const { path, shape } of entries) {
    const server = at(path) as { command: unknown; args?: unknown[] };
    if (shape === "opencode") server.command = [...PREFIX, ...(server.command as string[])];
    else {
      server.args = [...WRAP, server.command, ...(server.args ?? [])];
      server.command = "npx";
    }
  }
  if (!isDeepStrictEqual(jsonc(made).value, expected)) {
    throw new Error("the new text is not as planned, so nothing was changed");
  }
  const copy = keep(file);
  save(file, made);
  return copy;
}

/** Codex reads its own config, so it says whether the change is right. */
async function writeToml(file: string, entries: readonly Entry[], where: Where): Promise<string> {
  // Codex writes its config too, such as which folders it trusts: read it only after this wait.
  const before = await codexList(where);
  const text = readFileSync(file, "utf8");
  let made = text;
  for (const { path, written } of entries) {
    const name = path[0]!;
    const { command, args = [] } = before.find((one) => one.name === name)?.transport ?? {};
    if (!isDeepStrictEqual([command, ...args], written)) throw new Error(STALE);
    const next = rewriteToml(made, name, PREFIX);
    if (next === undefined) {
      throw new Error(`"${name}" is not written as [mcp_servers.${name}] with a command there`);
    }
    made = next;
  }
  const copy = keep(file);
  save(file, made);
  try {
    const after = await codexList(where);
    const expected = before.map((server) => {
      if (!entries.some(({ path }) => path[0] === server.name)) return server.transport;
      const { command, args = [] } = server.transport;
      return { ...server.transport, command: "npx", args: [...WRAP, command, ...args] };
    });
    const names = (servers: readonly { name: string }[]) => servers.map(({ name }) => name);
    const got = after.map((server) => server.transport);
    if (!isDeepStrictEqual(names(after), names(before)) || !isDeepStrictEqual(got, expected)) {
      throw new Error("Codex reads the new config in another way than planned");
    }
  } catch (error) {
    const { message } = error as Error;
    if (readFileSync(file, "utf8") !== made) {
      throw new Error(`${message}. The file changed since, so it stays. The old one is ${copy}`);
    }
    save(file, text);
    throw new Error(`${message}. The old config is back`);
  }
  return copy;
}

async function fix(diagnosed: readonly Diagnosed[], options: Options, where: Where): Promise<number> {
  const files = new Map<string, Map<string, Entry>>();
  const own = new Set<string>();
  for (const { worth } of diagnosed) {
    for (const entry of worth.flatMap(({ entries }) => entries)) {
      if (entry.shared || !entry.plain) {
        const why = entry.shared ? "others may use this file too" : "its arguments are not all texts";
        own.add(
          `In ${tilde(entry.file, where)}, put "npx ${WRAP.join(" ")}" before the command of ${entry.name} yourself: ${why}.`,
        );
        continue;
      }
      const changes = files.get(entry.file) ?? new Map<string, Entry>();
      files.set(entry.file, changes.set(entry.path.join("\n"), entry));
    }
  }
  const manual = [...own].join("\n");
  if (files.size === 0) {
    say(["Nothing to change.", manual].filter(Boolean).join("\n"));
    return 0;
  }
  for (const [file, changes] of files) {
    say(`\n${tilde(file, where)}`);
    for (const entry of changes.values()) {
      const hide = hider(secretsOf(entry, where));
      const old = brief(entry.written, hide);
      say(`  ${entry.name}: ${old}\n    → npx ${WRAP.join(" ")} ${old}`);
    }
  }
  if (manual) say(`\n${manual}`);
  const question = "Change these files? A copy of each is kept next to it.";
  if (!options.yes) {
    if (!interactive()) {
      say("\nNothing was changed. Run this in a terminal to answer, or add --yes.");
      return 0;
    }
    if (!(await confirm(question))) {
      say("Nothing was changed.");
      return 0;
    }
  }
  // Agents start their servers at once, and then several `npx` would install toolcue at once. Before
  // npm 11.6.1 that can break its cache. Installed once before, it is safe.
  try {
    // At home, where no package of a project's node_modules stands in.
    await says({ ...where, cwd: where.home }, "npx", [...WRAP.slice(0, 2), "--version"]);
  } catch (error) {
    const said = ((error as { said?: string }).said ?? "").replace(/\s+/g, " ").trim();
    const why = `${(error as Error).message}. ${clean(hider(shellSecrets(where))(said))}`;
    note(`npx cannot start toolcue, so nothing was changed: ${why}`);
    return 2;
  }
  let failed = 0;
  for (const [file, entries] of files) {
    const own = [...entries.values()];
    try {
      const copy =
        own[0]!.shape === "codex" ? await writeToml(file, own, where) : writeJson(file, own);
      say(`Changed ${tilde(file, where)}. The old one is ${tilde(copy, where)}`);
    } catch (error) {
      failed = 2;
      note(`${tilde(file, where)}: ${(error as Error).message}`);
    }
  }
  say("Restart your agents, so that they start these servers through toolcue wrap.");
  return failed;
}

/** Asks before the programs of files in this folder start, which others may have written. */
async function skippedFor(hosts: readonly Host[], options: Options, where: Where) {
  const project = hosts
    .flatMap(({ entries }) => entries)
    .filter((entry) => entry.project && entry.skip === undefined);
  if (project.length === 0 || options.project) return new Set<Entry>();
  if (interactive()) {
    note(question(project, where));
    if (await confirm("Start them too? Say yes only if you trust the folder.")) {
      return new Set<Entry>();
    }
  }
  return new Set(project);
}

function learnedWords(where: Where): Learned | undefined {
  const file = learnedFile(where);
  try {
    return readLearned(file);
  } catch (error) {
    note(`${tilde(file, where)}: ${(error as Error).message}`);
    return undefined;
  }
}

export async function doctor(options: Options, where: Where = here()): Promise<number> {
  const { agent } = options;
  if (agent !== undefined && !(AGENTS as readonly string[]).includes(agent)) {
    throw new Error(`--agent is one of ${AGENTS.join(", ")}`);
  }
  const ids = agent === undefined ? AGENTS : [agent as AgentId];
  const hosts = (await Promise.all(ids.map((id) => find(id, where)))).filter(
    ({ present, entries, errors }) =>
      (agent !== undefined || present) && (entries.length > 0 || errors.length > 0),
  );
  if (hosts.length === 0) {
    const whose = agent ?? "Codex, Claude Code, Claude Desktop, Cursor, VS Code, OpenCode or Pi";
    say(`No MCP servers in the settings of ${whose}.`);
    return 0;
  }
  const skipped = await skippedFor(hosts, options, where);
  const startable = hosts
    .flatMap(({ entries }) => entries)
    .filter((entry) => entry.skip === undefined && !skipped.has(entry));
  const listed = await listAll(startable, where);
  const learned = learnedWords(where);
  const diagnosed = hosts.map((host) => diagnose(host, listed, skipped, learned));
  if (options.prompt) {
    const open = new Map<string, Definition>();
    for (const tool of diagnosed.flatMap((one) => one.open)) {
      open.set(JSON.stringify([tool.server, tool.name, tool.description]), tool);
    }
    const text = prompt(check([...open.values()], {}, [], []), [...open.values()]);
    say(text || "Every tool has searches.");
    return 0;
  }
  diagnosed.forEach((one, at) => {
    if (at > 0) say("");
    print(one, where);
  });
  if (learned === undefined) {
    say(`\n"${NPX} learn" reads the past sessions of your agents, and takes the words that they used for these tools and the calls that kept failing.`);
  }
  if (options.fix) return fix(diagnosed, options, where);
  const worth = new Map<string, string[]>();
  for (const { host, worth: some } of diagnosed) {
    for (const { label } of some) worth.set(label, [...(worth.get(label) ?? []), host.title]);
  }
  if (worth.size === 0) return 0;
  const names = [...worth].map(([name, titles]) => `${name} (${titles.join(", ")})`).join(", ");
  say(
    `\ntoolcue wrap would help: ${names}. Run "${NPX} doctor --fix": it shows the change, asks, and keeps a copy of each file.`,
  );
  return 0;
}
