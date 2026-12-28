/**
 * Finds the MCP settings of agents and reads them as each agent does. Where the files are and what
 * they can say comes from the documentation or the source of each agent, December 2026.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import * as util from "node:util";
import { launch, type Server } from "./client.js";
import { jsonc, tomlServer } from "./edit.js";

export const AGENTS = [
  "codex",
  "claude-code",
  "claude-desktop",
  "cursor",
  "vscode",
  "opencode",
  "pi",
] as const;
export type AgentId = (typeof AGENTS)[number];

export interface Where {
  readonly home: string;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
}

export const here = (): Where => ({
  home: homedir(),
  cwd: process.cwd(),
  env: process.env,
  platform: process.platform,
});

/** A path as a person writes it. */
export const tilde = (file: string, { home }: Where) =>
  file.startsWith(home + sep) ? `~${file.slice(home.length)}` : file;

/** How the agent reaches a tool: by its search, without one, or not at all. */
export type Use = "search" | "direct" | "hidden";

export interface Entry {
  readonly name: string;
  /** How to start it, with all variables filled in. */
  readonly server: Server;
  readonly file: string;
  /** It starts with files of the current folder, which others may have written: ask first. */
  readonly project: boolean;
  /** It is from a plugin of Claude Code, whose next update overwrites any change to its files. */
  readonly plugin?: boolean;
  /** Why it is so. */
  readonly why?: string | undefined;
  /** Its file is one of the current folder, which others may use too. */
  readonly shared: boolean;
  /** Where it is in the file: the path in JSON, the name in the config of Codex. */
  readonly path: readonly string[];
  readonly shape: "mcp" | "opencode" | "codex";
  /** The command and its arguments, as the file writes them. */
  readonly written: readonly string[];
  /** Whether all of them are texts, so that they can be written back as they are. */
  readonly plain: boolean;
  /** For a URL server: the URL and the names of its headers, as the file writes them. */
  readonly address?: string | undefined;
  /** The files of folders that say how it starts. */
  readonly from: readonly string[];
  /** The names of the variables that the file sets, and what its values take from elsewhere. */
  readonly sets: readonly string[];
  readonly reads: readonly string[];
  /** The folder and the file with variables that it names, as written. */
  readonly cwd?: string | undefined;
  readonly envFile?: string | undefined;
  /** Values that are not to be printed. */
  readonly secrets: readonly string[];
  /** Why it cannot be started here. */
  readonly skip?: string | undefined;
  readonly use: (tool: string) => Use;
}

export interface Host {
  readonly id: AgentId;
  readonly title: string;
  /** Its search in `searches.ts`, if it is published and repeated there. */
  readonly search?: string | undefined;
  /** What to know about how it finds tools. */
  readonly about: string;
  /** Whether it seems to be used on this computer. */
  readonly present: boolean;
  readonly entries: readonly Entry[];
  readonly errors: readonly string[];
}

const ABOUT: Record<AgentId, { title: string; search?: string; about: string }> = {
  codex: {
    title: "Codex",
    search: "Codex",
    about: "If its model has a tool search, the MCP tools come only through it.",
  },
  "claude-code": {
    title: "Claude Code",
    about: "How Claude Code searches is not published. Its claude.ai connectors are not read, nor plugins that are not from a marketplace.",
  },
  "claude-desktop": {
    title: "Claude Desktop",
    about: "How Claude Desktop picks tools is not published.",
  },
  cursor: { title: "Cursor", about: "How Cursor searches is not published." },
  vscode: {
    title: "VS Code",
    about: "The search of VS Code is not among those that toolcue repeats.",
  },
  opencode: {
    title: "OpenCode",
    search: "OpenCode",
    about: "It lists a part of the MCP tools to the model and finds the others by search.",
  },
  pi: {
    title: "Pi",
    search: "Pi",
    about: "Its codemode and tool_search reach the tools that are not direct.",
  },
};

type Raw = Readonly<Record<string, unknown>>;
type Fill = (text: string) => string;

const isObject = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isText) : []);
const table = (value: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries(isObject(value) ? value : {}).flatMap(([name, own]) =>
      own === null || own === undefined ? [] : [[name, String(own)]],
    ),
  );

/** One file of settings, in the order from the least to the most important. */
interface Source {
  readonly file: string;
  /** The path to the servers in it. */
  readonly at: readonly string[];
  readonly style: "claude" | "editor" | "opencode" | "pi" | "none";
  readonly project?: boolean;
  /** Where its servers start if they do not say. Without it, at home. */
  readonly in?: string;
}

/** The variables that each agent fills in. */
function filler({ style, file, project }: Source, { env, home, cwd }: Where): Fill {
  if (style === "claude" || style === "pi") {
    return (text) =>
      text.replace(/\$\{(\w+)(?::-([^}]*))?\}/g, (all, name, other) => env[name] ?? other ?? all);
  }
  if (style === "editor") {
    const folder = project ? dirname(dirname(file)) : cwd;
    const known: Record<string, string> = {
      userHome: home,
      workspaceFolder: folder,
      workspaceFolderBasename: basename(folder),
      pathSeparator: sep,
      "/": sep,
    };
    return (text) =>
      text.replace(/\$\{([^}]*)\}/g, (all, name: string) =>
        name.startsWith("env:") ? (env[name.slice(4)] ?? "") : (known[name] ?? all),
      );
  }
  if (style === "opencode") {
    const read = (path: string) => {
      const own = path.startsWith("~/") ? join(home, path.slice(2)) : resolve(dirname(file), path);
      return existsSync(own) ? readFileSync(own, "utf8").trim() : "";
    };
    return (text) =>
      text
        .replace(/\{env:([^}]*)\}/g, (_, name) => env[name] ?? "")
        .replace(/\{file:([^}]*)\}/g, (_, path) => read(path));
  }
  return (text) => text;
}

interface Found {
  readonly name: string;
  readonly raw: Raw;
  readonly source: Source;
  readonly path: readonly string[];
  /** The files of folders that say how it starts. */
  readonly from: readonly string[];
  /** For one of a plugin: the variables that Claude Code gives it. */
  readonly vars?: Readonly<Record<string, string>>;
}

function read(sources: readonly Source[], errors: string[]): Found[] {
  const seen = new Set<string>();
  return sources.flatMap((source) => {
    const { file, style } = source;
    if (!existsSync(file)) return [];
    // A file of the home folder can also be one of the current folder.
    const same = JSON.stringify([realpathSync(file), source.at]);
    if (seen.has(same)) return [];
    seen.add(same);
    let value: unknown;
    try {
      value = jsonc(readFileSync(file, "utf8")).value;
    } catch (error) {
      errors.push(`${file}: ${(error as Error).message}`);
      return [];
    }
    let at = source.at;
    const inner = (path: readonly string[]) =>
      path.reduce((own, key) => (isObject(own) ? own[key] : undefined), value);
    // OpenCode 2 has them one level deeper than before.
    if (style === "opencode") {
      const servers = inner(["mcp", "servers"]);
      at = isObject(servers) && !("type" in servers) ? ["mcp", "servers"] : ["mcp"];
    }
    const servers = inner(at);
    const from = source.project ? [file] : [];
    return Object.entries(isObject(servers) ? servers : {}).flatMap(([name, raw]) =>
      isObject(raw) ? [{ name, raw, source, path: [...at, name], from }] : [],
    );
  });
}

/** `over` in `under`, object by object. */
function deep(under: Raw, over: Raw): Raw {
  const made: Record<string, unknown> = { ...under };
  for (const [key, own] of Object.entries(over)) {
    const before = made[key];
    made[key] = isObject(before) && isObject(own) ? deep(before, own) : own;
  }
  return made;
}

/** What a file of Pi without a command may change in another: not how the server starts. */
const SWITCHES = ["enabled", "exposure", "toolExposure"];

/** The nearest definition of a name wins, and OpenCode's first format merges all of them. */
function merged(found: readonly Found[], separate: boolean): Found[] {
  const servers = new Map<string, Found>();
  for (const next of found) {
    const key = separate ? `${next.source.file}\n${next.name}` : next.name;
    const before = servers.get(key);
    const whole = next.raw.command !== undefined || next.raw.url !== undefined;
    if (before === undefined) servers.set(key, next);
    else if (next.source.style === "opencode" && !(next.path.length > 2 && whole)) {
      const changes = Object.keys(next.raw).some((one) => one !== "enabled" && one !== "disabled");
      servers.set(key, {
        ...(whole ? next : before),
        raw: deep(before.raw, next.raw),
        from: [...before.from, ...(changes ? next.from : [])],
      });
    } else if (whole) servers.set(key, next);
    else if (next.source.style === "pi") {
      const switches = Object.entries(next.raw).filter(([one]) => SWITCHES.includes(one));
      servers.set(key, { ...before, raw: { ...before.raw, ...Object.fromEntries(switches) } });
    }
    // The others take an entry as a whole, so a part of one says nothing.
  }
  return [...servers.values()];
}

const off = ({ raw }: Found) => raw.disabled === true || raw.enabled === false;

/** How the agent reaches each tool of one server. */
function use({ raw, source }: Found): (tool: string) => Use {
  if (source.style === "opencode") return () => (raw.codemode === false ? "direct" : "search");
  if (source.style === "pi") {
    const fits = (pattern: string, tool: string) =>
      new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(
        tool,
      );
    const own = Object.entries(isObject(raw.toolExposure) ? raw.toolExposure : {});
    return (tool) => {
      const [, exposure = raw.exposure] =
        own.find(([name]) => name === tool) ??
        own.find(([pattern]) => fits(pattern, tool)) ??
        [];
      return exposure === "direct" || exposure === "hidden" ? exposure : "search";
    };
  }
  // The portable format of VS Code and Copilot can name the tools to use.
  const only = texts(raw.tools);
  return (tool) => (only.length === 0 || only.includes("*") || only.includes(tool) ? "search" : "hidden");
}

/** `parseEnv` is new in Node 20.12. */
const parseEnv = (util as { parseEnv?: (text: string) => Record<string, string> }).parseEnv;

/** Stands for the current folder, to see whether filling in brings it into a value. */
const FOLDER = "\0folder";

/** Keys that Claude Code keeps from the URLs of servers of a folder or a plugin. */
const CLOUD = /^(ANTHROPIC|CLAUDE|AWS|AZURE|GOOGLE|GCP)_|^(NPM_TOKEN|HTTPS?_PROXY)$/i;

/** Agents that give their servers all variables of their own. */
const INHERITS = new Set<AgentId>(["claude-code", "opencode", "pi"]);

function entry(id: AgentId, found: Found, where: Where): Entry {
  const { name, raw, source, path, vars } = found;
  const fill = filler(source, { ...where, env: { ...where.env, ...vars } });
  const relative = (value: unknown) => isText(value) && !isAbsolute(fill(value));
  // A server of the user that runs with files of the current folder needs a yes as well. Its values
  // are filled with a mark for the folder, so no way of writing a variable is missed. npm sets
  // INIT_CWD where `npx` runs.
  const marked = filler(source, {
    ...where,
    cwd: FOLDER,
    env: { ...where.env, ...vars, PWD: FOLDER, INIT_CWD: FOLDER, CLAUDE_PROJECT_DIR: FOLDER },
  });
  const bound =
    found.from.length === 0 &&
    (marked(JSON.stringify(raw)).includes(FOLDER) || relative(raw.cwd) || relative(raw.envFile));
  const from = bound ? [source.file] : found.from;
  const project = from.length > 0;
  const sent =
    (found.from.length > 0 || vars !== undefined) && source.style === "claude"
      ? filler(source, {
          ...where,
          env: {
            ...Object.fromEntries(
              Object.entries(where.env).map(([key, own]) => [key, CLOUD.test(key) ? "" : own]),
            ),
            ...vars,
          },
        })
      : fill;
  const open = source.style === "opencode";
  // Some files have numbers in them.
  const all = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);
  const written = open ? all(raw.command) : isText(raw.command) ? [raw.command, ...all(raw.args)] : [];
  const list = open ? raw.command : raw.args;
  const plain = list === undefined || (Array.isArray(list) && list.every(isText));
  // Pi fills variables only into these.
  const filled = (value: unknown, by: Fill) =>
    Object.fromEntries(Object.entries(table(value)).map(([key, own]) => [key, by(own)]));
  const env = filled(open ? raw.environment : raw.env, fill);
  const headers = filled(raw.headers, sent);
  const [command = "", ...args] = source.style === "pi" ? written : written.map(fill);
  const url = isText(raw.url) ? sent(raw.url) : undefined;
  const names = Object.keys(table(raw.headers));
  // Servers of the user start at home, so that nothing of the current folder comes into play: there,
  // `npx` would run a package of its node_modules, and read its `.npmrc`.
  const cwd = isText(raw.cwd)
    ? resolve(project ? where.cwd : where.home, fill(raw.cwd))
    : project
      ? undefined
      : (source.in ?? where.home);
  if (isText(raw.envFile) && parseEnv !== undefined) {
    const file = resolve(where.cwd, fill(raw.envFile));
    if (existsSync(file)) Object.assign(env, { ...parseEnv(readFileSync(file, "utf8")), ...env });
  }
  const given = [...Object.values(env), ...Object.values(headers)];
  const said = [command, ...args, url ?? "", ...given];
  const skip = said.some((text) => /\$\{(input|command):/.test(text))
    ? "it asks you for a value in VS Code"
    : said.some((text) => text.includes("${user_config."))
      ? "it takes settings of the plugin, which doctor does not read"
      : source.style === "pi" && given.some((text) => text.startsWith("!"))
        ? "a value comes from a command, which is not run here"
        : command === "" && url === undefined
          ? 'it has no "command" and no "url"'
          : undefined;
  const inherited = INHERITS.has(id) ? table(where.env) : {};
  // A plugin learns the folder where it starts.
  const its = vars && { ...vars, CLAUDE_PROJECT_DIR: project ? where.cwd : where.home };
  // What the values take, such as "${NAME}", "{env:NAME}" or "{file:PATH}".
  const taken = [open ? raw.environment : raw.env, raw.headers].flatMap((one) =>
    Object.values(table(one)).flatMap((text) => text.match(/\$\{[^}]*\}|\{(?:env|file):[^}]*\}/g) ?? []),
  );
  return {
    name,
    server:
      url !== undefined && command === ""
        ? { url, headers }
        : {
            command,
            args,
            env: {
              ...inherited,
              // PWD says where it runs, so that nothing reaches into the current folder through it.
              ...(cwd !== undefined && inherited.PWD !== undefined && { PWD: cwd }),
              ...its,
              ...env,
            },
            ...(cwd !== undefined && { cwd }),
          },
    file: source.file,
    project,
    plugin: vars !== undefined,
    why: !project
      ? undefined
      : bound
        ? "it uses files of this folder"
        : vars === undefined
          ? "it is from a file in this folder"
          : "a file in this folder turns its plugin on",
    shared: source.project ?? false,
    path,
    shape: open ? "opencode" : "mcp",
    written,
    plain,
    address:
      isText(raw.url) && command === ""
        ? `${raw.url}${names.length > 0 ? ` with the headers ${names.join(", ")}` : ""}`
        : undefined,
    from,
    sets: Object.keys(table(open ? raw.environment : raw.env)),
    reads: [...new Set(taken)],
    cwd: isText(raw.cwd) ? raw.cwd : undefined,
    envFile: isText(raw.envFile) ? raw.envFile : undefined,
    secrets: given,
    skip,
    use: use(found),
  };
}

/** An installed plugin as `claude plugin list --json` shows it. */
interface Plugin {
  readonly id: string;
  readonly enabled: boolean;
  readonly installPath: string;
  /** Where one is loaded from that stays in the folder of its marketplace. */
  readonly readFromFolder?: string;
  readonly mcpServers?: unknown;
  readonly mcpServerNamespace?: string;
}

const turnsOn = (id: string) => (file: string) => {
  const settings = json(file);
  return isObject(settings) && isObject(settings.enabledPlugins) && settings.enabledPlugins[id] === true;
};

/**
 * The servers of the plugins that Claude Code has on here. Claude Code itself says which plugins
 * those are and what their servers are, so its rules for that are not written again.
 */
async function claudePlugins(where: Where, errors: string[]): Promise<Found[]> {
  const { home, cwd, env } = where;
  const config = env.CLAUDE_CONFIG_DIR ?? join(home, ".claude");
  const kept = env.CLAUDE_CODE_PLUGIN_CACHE_DIR ?? join(config, "plugins");
  if (!existsSync(join(kept, "installed_plugins.json"))) return [];
  let installed: readonly Plugin[];
  try {
    // Without its own traffic, such as telemetry.
    const quiet = { ...where, env: { ...env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" } };
    installed = JSON.parse(await says(quiet, "claude", ["plugin", "list", "--json"]));
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    const why = missing ? '"claude" is not on your PATH' : '"claude plugin list --json" failed';
    errors.push(`the plugins: ${why}`);
    return [];
  }
  const own = join(config, "settings.json");
  const ofFolders = [...new Set([rootOf(cwd), cwd])].flatMap((folder) =>
    ["settings.json", "settings.local.json"].map((name) => join(folder, ".claude", name)),
  );
  return installed.flatMap((plugin) => {
    const { id, enabled, mcpServers, mcpServerNamespace = id.split("@")[0] } = plugin;
    if (!enabled || !isObject(mcpServers)) return [];
    // One that only a file of this folder turns on starts only on a yes.
    const from = turnsOn(id)(own) ? [] : ofFolders.filter(turnsOn(id));
    const source: Source = { file: kept, at: [], style: "claude", project: from.length > 0 };
    const vars = {
      CLAUDE_PLUGIN_ROOT: plugin.readFromFolder ?? plugin.installPath,
      CLAUDE_PLUGIN_DATA: join(kept, "data", id.replace(/[^\w-]/g, "-")),
      CLAUDE_PROJECT_DIR: cwd,
    };
    // A plugin may leave a URL empty for its user to fill in, and Claude Code then does not connect.
    return Object.entries(mcpServers).flatMap(([key, raw]) =>
      isObject(raw) && raw.url !== ""
        ? [{ name: `plugin:${mcpServerNamespace}:${key}`, raw, source, path: [], from, vars }]
        : [],
    );
  });
}

/** What Claude Code compares, to start the server of a plugin only if no other is the same. */
function endpoint({ server }: Entry): string {
  if (server.url === undefined) return JSON.stringify([server.command, ...(server.args ?? [])]);
  try {
    const url = new URL(server.url);
    url.pathname = url.pathname.replace(/\/$/, "");
    return url.href;
  } catch {
    return server.url;
  }
}

/** `from` and the folders above it, up to `stop`. */
function up(from: string, stop?: string): string[] {
  const folders = [from];
  for (let at = from; at !== stop && dirname(at) !== at; ) folders.push((at = dirname(at)));
  return folders;
}

const rootOf = (cwd: string) => up(cwd).find((folder) => existsSync(join(folder, ".git"))) ?? cwd;

const configHome = ({ home, env }: Where) => env.XDG_CONFIG_HOME ?? join(home, ".config");

/** Where programs with a window keep their settings. */
function appData(where: Where): string {
  const { home, env, platform } = where;
  if (platform === "win32") return env.APPDATA ?? join(home, "AppData", "Roaming");
  if (platform === "darwin") return join(home, "Library", "Application Support");
  return configHome(where);
}

interface Layout {
  readonly present: boolean;
  readonly sources: readonly Source[];
  /** Names of the user's own servers that are turned off elsewhere. */
  readonly off?: ReadonlySet<string>;
  /** Names that the user rejected in the files of folders. */
  readonly rejected?: ReadonlySet<string>;
  /** Files that do not take the place of each other. */
  readonly separate?: true;
}

function json(file: string): unknown {
  try {
    return jsonc(readFileSync(file, "utf8")).value;
  } catch {
    return undefined;
  }
}

/** The servers of Claude Code: for the user, for this folder only, and those that it shares. */
function claudeCode(where: Where): Layout {
  const { home, cwd, env } = where;
  const own = env.CLAUDE_CONFIG_DIR;
  const file = join(own ?? home, ".claude.json");
  const root = rootOf(cwd);
  const settings = json(file);
  const projects = isObject(settings) && isObject(settings.projects) ? settings.projects : {};
  const project = [root, existsSync(root) ? realpathSync(root) : root].find((at) => at in projects);
  const folder = project === undefined ? undefined : projects[project];
  const rejected = [
    folder,
    json(join(own ?? join(home, ".claude"), "settings.json")),
    json(join(root, ".claude", "settings.json")),
    json(join(root, ".claude", "settings.local.json")),
  ].flatMap((one) => (isObject(one) ? texts(one.disabledMcpjsonServers) : []));
  const shared = up(cwd, root)
    .reverse()
    .map((at): Source => ({
      file: join(at, ".mcp.json"),
      at: ["mcpServers"],
      style: "claude",
      project: true,
    }));
  return {
    present: existsSync(file),
    off: new Set(isObject(folder) ? texts(folder.disabledMcpServers) : []),
    rejected: new Set(rejected),
    sources: [
      { file, at: ["mcpServers"], style: "claude" },
      ...shared,
      { file, at: ["projects", project ?? root, "mcpServers"], style: "claude", in: root },
    ],
  };
}

function layout(id: Exclude<AgentId, "codex">, where: Where): Layout {
  const { home, cwd, env } = where;
  const root = rootOf(cwd);
  if (id === "claude-code") return claudeCode(where);
  if (id === "claude-desktop") {
    const file = join(appData(where), "Claude", "claude_desktop_config.json");
    return { present: existsSync(file), sources: [{ file, at: ["mcpServers"], style: "none" }] };
  }
  if (id === "cursor") {
    return {
      present: existsSync(join(home, ".cursor")),
      sources: [
        { file: join(home, ".cursor", "mcp.json"), at: ["mcpServers"], style: "editor" },
        {
          file: join(root, ".cursor", "mcp.json"),
          at: ["mcpServers"],
          style: "editor",
          project: true,
        },
      ],
    };
  }
  if (id === "vscode") {
    // VS Code keeps its own files, and those that Copilot reads too.
    const user = join(appData(where), "Code", "User");
    const copilot = env.COPILOT_HOME ?? join(home, ".copilot");
    return {
      present: existsSync(user) || existsSync(copilot),
      separate: true,
      sources: [
        { file: join(user, "mcp.json"), at: ["servers"], style: "editor" },
        { file: join(copilot, "mcp-config.json"), at: ["mcpServers"], style: "claude" },
        {
          file: join(root, ".vscode", "mcp.json"),
          at: ["servers"],
          style: "editor",
          project: true,
        },
        { file: join(root, ".mcp.json"), at: ["mcpServers"], style: "claude", project: true },
      ],
    };
  }
  if (id === "opencode") {
    const user = join(configHome(where), "opencode");
    const files = (folder: string, project: boolean, names = ["opencode.json", "opencode.jsonc"]) =>
      names.map((name): Source => ({
        file: join(folder, name),
        at: ["mcp"],
        style: "opencode",
        project,
      }));
    // It stops at the worktree, and without git only at the root of the disk.
    const above = up(cwd, up(cwd).find((folder) => existsSync(join(folder, ".git")))).reverse();
    return {
      present: existsSync(user),
      sources: [
        ...files(user, false, ["config.json", "opencode.json", "opencode.jsonc"]),
        ...files(join(home, ".opencode"), false),
        ...above.flatMap((folder) => files(folder, true)),
        ...above.flatMap((folder) => files(join(folder, ".opencode"), true)),
      ],
    };
  }
  const agent = env.PI_CODING_AGENT_DIR ?? join(home, ".pi", "agent");
  return {
    present: existsSync(agent),
    sources: [
      { file: join(agent, "mcp.json"), at: ["mcpServers"], style: "pi" },
      { file: join(cwd, ".pi", "mcp.json"), at: ["mcpServers"], style: "pi", project: true },
    ],
  };
}

/** A server as `codex mcp list --json` shows it. */
export interface CodexServer {
  readonly name: string;
  readonly enabled: boolean;
  readonly transport: {
    readonly type: string;
    readonly command?: string;
    readonly args?: readonly string[];
    readonly env?: unknown;
    readonly env_vars?: readonly (string | { readonly name: string })[];
    readonly cwd?: string | null;
    readonly url?: string;
    readonly bearer_token_env_var?: string | null;
    readonly http_headers?: unknown;
    readonly env_http_headers?: unknown;
  };
}

/** What a command writes, with the variables of the user. */
export function says(where: Where, command: string, args: readonly string[]): Promise<string> {
  // On Windows, cmd.exe would take a program of the current folder before one of the PATH.
  const env = { ...table(where.env), NoDefaultCurrentDirectoryInExePath: "1" };
  const child = launch({ command, args, env, cwd: where.cwd }, { stderr: "pipe" });
  child.stdin?.end();
  let out = "";
  let said = "";
  child.stdout!.setEncoding("utf8").on("data", (text) => (out += text));
  child.stderr!.setEncoding("utf8").on("data", (text) => (said = (said + text).slice(-500)));
  const late = setTimeout(() => child.kill(), 120_000);
  return new Promise<string>((done, fail) => {
    child.once("error", fail);
    child.once("close", (code) => {
      if (code === 0) done(out);
      else {
        const error = new Error(`"${command} ${args.join(" ")}" stopped with code ${code}`);
        fail(Object.assign(error, { said }));
      }
    });
  }).finally(() => clearTimeout(late));
}

export async function codexList(where: Where): Promise<readonly CodexServer[]> {
  return JSON.parse(await says(where, "codex", ["mcp", "list", "--json"]));
}

export const codexConfig = ({ home, env }: Where) =>
  join(env.CODEX_HOME ?? join(home, ".codex"), "config.toml");

async function codexEntry(where: Where, { name, transport }: CodexServer): Promise<Entry> {
  const tools = JSON.parse(await says(where, "codex", ["mcp", "get", name, "--json"]));
  const only: string[] | null = Array.isArray(tools.enabled_tools) ? texts(tools.enabled_tools) : null;
  const not = texts(tools.disabled_tools);
  const fromShell = (value: unknown) =>
    Object.fromEntries(
      Object.entries(table(value)).flatMap(([key, variable]) =>
        where.env[variable] === undefined ? [] : [[key, where.env[variable]!]],
      ),
    );
  const variables = (transport.env_vars ?? []).map((one) => (isText(one) ? one : one.name));
  const env = {
    ...fromShell(Object.fromEntries(variables.map((variable) => [variable, variable]))),
    ...table(transport.env),
  };
  const token = transport.bearer_token_env_var;
  const headers = {
    ...table(transport.http_headers),
    ...fromShell(transport.env_http_headers),
    ...(token && where.env[token] !== undefined && { Authorization: `Bearer ${where.env[token]}` }),
  };
  const { command = "", args = [], url } = transport;
  const own = codexConfig(where);
  const folders = up(where.cwd, rootOf(where.cwd)).map((folder) => join(folder, ".codex", "config.toml"));
  const fromFolder = folders.some((file) => {
    try {
      return file !== own && tomlServer(readFileSync(file, "utf8"), name) !== undefined;
    } catch {
      return false;
    }
  });
  const cwd = transport.cwd ? resolve(where.home, transport.cwd) : fromFolder ? undefined : where.home;
  return {
    name,
    server:
      url === undefined ? { command, args, env, ...(cwd && { cwd }) } : { url, headers },
    file: codexConfig(where),
    // Codex reads the files of a folder only if the user trusts it.
    project: false,
    shared: false,
    path: [name],
    shape: "codex",
    written: url === undefined ? [command, ...args] : [],
    plain: true,
    from: [],
    sets: [],
    reads: [],
    secrets: [...Object.values(env), ...Object.values(headers)],
    use: (tool) => (not.includes(tool) || (only && !only.includes(tool)) ? "hidden" : "search"),
  };
}

async function codex(where: Where): Promise<Host> {
  const host = { id: "codex" as const, ...ABOUT.codex };
  try {
    const on = (await codexList(where)).filter(({ enabled }) => enabled);
    const entries = await Promise.all(on.map((server) => codexEntry(where, server)));
    return { ...host, present: true, entries, errors: [] };
  } catch (error) {
    const file = codexConfig(where);
    const present = existsSync(file);
    // What Codex writes can show lines of the file with their secrets, so only the place is taken.
    const at = /config\.toml:(\d+):(\d+)/.exec((error as { said?: string }).said ?? "");
    const place = at ? `, line ${at[1]}, column ${at[2]}` : "";
    const errors = present
      ? [`${file}: "codex mcp list" failed${place}. Run it to see why`]
      : [];
    return { ...host, present, entries: [], errors };
  }
}

/** The servers of one agent that are on. */
export async function find(id: AgentId, where: Where): Promise<Host> {
  if (id === "codex") return codex(where);
  const plan = layout(id, where);
  const { present, sources, separate } = plan;
  const errors: string[] = [];
  const fromFolder = ({ from }: Found) => from.length > 0;
  const defined = read(sources, errors).filter(
    (found) => !(fromFolder(found) && plan.rejected?.has(found.name)),
  );
  const entries = merged(defined, separate ?? false)
    .filter((found) => !off(found) && !(!fromFolder(found) && plan.off?.has(found.name)))
    .map((found) => entry(id, found, where));
  if (id === "claude-code") {
    // As Claude Code: one server of a name, and none with the command or URL of yours or of one before.
    const taken = new Set(entries.filter(({ shared }) => !shared).map(endpoint));
    for (const found of await claudePlugins(where, errors)) {
      if (plan.off?.has(found.name)) continue;
      const one = entry(id, found, where);
      const at = endpoint(one);
      if (!taken.has(at) && !taken.has(one.name)) entries.push(one);
      taken.add(at).add(one.name);
    }
  }
  return { id, ...ABOUT[id], present, entries, errors };
}
