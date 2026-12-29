#!/usr/bin/env node
import { parseArgs } from "node:util";
import { check, strangers, type Wanted } from "./check.js";
import { list, NPX, VERSION, type Server } from "./client.js";
import { doctor } from "./doctor.js";
import { definitions, publicTools, readSetup, type Setup } from "./files.js";
import { here } from "./hosts.js";
import { more } from "./known.js";
import { learn, learnDaily } from "./learn.js";
import { learnedFile, readLearned, type Learned } from "./learned.js";
import { Policy } from "./policy.js";
import { print, prompt } from "./report.js";
import type { Definition } from "./searches.js";
import { wrap } from "./wrap.js";

const HELP = `Do agents find the tools of an MCP server?

  toolcue check toolcue.json
  toolcue check https://example.com/mcp
  toolcue check -- node server.js

This lists the tools and tries searches for them in the tool searches of 18 open agents and
frameworks, among 525 tools of other servers. The file has the servers as MCP clients
write them, and what agents may search for:

  {
    "mcpServers": {"tickets": {"command": "node", "args": ["server.js"]}},
    "searches": {"create_ticket": ["report a bug", "open a support request"]}
  }

For popular servers, toolcue has searches. For others without any, it prints a prompt that
lets a model write them.

  --min PERCENT   fail if the tools are shown less often than this
  --prompt        print only the prompt, for the tools without searches
  --alone         leave out the tools of other servers
  --json          print the result as JSON
  --version

Does your agent miss the tools of your servers?

  toolcue doctor

This reads the MCP settings of Codex, Claude Code, Claude Desktop, Cursor, VS Code,
OpenCode and Pi, starts their servers as the agents do, and says for each agent what
its search misses. It changes nothing.

  --agent NAME    only codex, claude-code, claude-desktop, cursor, vscode, opencode or pi
  --fix           put "toolcue wrap" before the servers where it helps, after you say yes;
                  the old files are kept
  --yes           with --fix, change without asking
  --project       also start the servers of files in this folder, without asking
  --prompt        print a prompt for the tools that have no searches

Let your agent learn from its past sessions:

  toolcue learn

This reads the sessions that Claude Code, Codex and Pi keep on this computer: what they
searched for and said when they needed a tool of an MCP server, and which calls failed the
same way again and again. It keeps the general words of that, and what worked instead, for
"toolcue wrap". It keeps no values, and sends nothing anywhere.

  --agent NAME    only claude-code, codex or pi
  --daily         from now on, also learn once a day, when a server behind wrap starts

Or put it there yourself. In the settings of your agent, start the server like this:

  npx -y toolcue@${VERSION} wrap -- npx -y @sentry/mcp-server
  npx -y toolcue@${VERSION} wrap /home/me/toolcue.json tickets

It passes everything on, but the descriptions get searches as examples: for popular servers
those that toolcue knows, for a server from a file those in the file, and what "learn" found.
They also say how to call the tool so that it does not fail as before.
`;

/** For `npx`, which may have to install the server first. */
const PATIENCE = 120_000;

/** The server that a command starts. It gets all variables, because the user started it. */
function started([command = "", ...args]: readonly string[]): Server {
  return { command, args, env: process.env as Record<string, string> };
}

function setupOf(target: string | undefined, command: readonly string[]): Setup {
  const only = (server: Server) => ({ servers: { "": server }, tools: [], searches: {} });
  if (command.length > 0) return only(started(command));
  if (target === undefined) throw new Error("name a file, a URL, or a command after --");
  return /^https?:\/\//.test(target) ? only({ url: target }) : readSetup(target);
}

async function toolsOf([name, server]: [string, Server]): Promise<Definition[]> {
  try {
    const listing = await list(server, PATIENCE);
    const { instructions = listing.instructions } = server;
    return definitions(name || listing.name, { ...listing, instructions });
  } catch (error) {
    throw new Error(`${name || server.url || server.command}: ${(error as Error).message}`);
  }
}

/** What a file can call these tools. */
const keysOf = (tools: readonly Definition[]) =>
  new Set(tools.flatMap(({ server, name }) => [name, `${server}/${name}`]));

/** The server must start also if something is wrong with what was learned. */
function learnedWords(): Learned | undefined {
  const file = learnedFile(here());
  try {
    const learned = readLearned(file);
    if (learned !== undefined) learnDaily(file, learned);
    return learned;
  } catch (error) {
    console.error(`toolcue: ${file} cannot be read: ${(error as Error).message}`);
    return undefined;
  }
}

function wrapped(names: readonly string[], command: readonly string[]): Promise<number> {
  const [file, name, ...rest] = names;
  if (rest.length > 0 || (file === undefined) === (command.length === 0)) {
    throw new Error("wrap needs either a command after --, or a file and the name of a server");
  }
  const learned = learnedWords();
  if (file === undefined) return wrap("", started(command), {}, learned);
  const { servers, searches } = readSetup(file);
  const [only = "", ...others] = Object.keys(servers);
  const chosen = name ?? only;
  const server = servers[chosen];
  if (server === undefined || (name === undefined && others.length > 0)) {
    throw new Error(`name one of the servers in ${file}: ${Object.keys(servers).join(", ")}`);
  }
  if (server.command === undefined) {
    throw new Error(`"${chosen}" has no "command". For a URL, "npx -y mcp-remote URL" is one`);
  }
  return wrap(chosen, server, searches, learned);
}

function say(text: string): number {
  console.log(text);
  return 0;
}

async function main(): Promise<number> {
  const end = process.argv.indexOf("--");
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2, end < 0 ? undefined : end),
    allowPositionals: true,
    options: {
      min: { type: "string" },
      prompt: { type: "boolean" },
      alone: { type: "boolean" },
      json: { type: "boolean" },
      agent: { type: "string" },
      fix: { type: "boolean" },
      yes: { type: "boolean" },
      project: { type: "boolean" },
      daily: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
    },
  });
  if (values.version) return say(VERSION);
  const [action, ...names] = positionals;
  if (values.help || action === undefined) return say(HELP);
  const command = end < 0 ? [] : process.argv.slice(end + 1);
  if (action === "wrap") return wrapped(names, command);
  if (action === "learn") {
    if (names.length > 0 || command.length > 0) throw new Error(`see ${NPX} --help`);
    return learn({ agent: values.agent, daily: values.daily ?? false });
  }
  if (action === "doctor") {
    if (names.length > 0 || command.length > 0) throw new Error(`see ${NPX} --help`);
    const { agent, fix = false, yes = false, project = false, prompt = false } = values;
    return doctor({ agent, fix, yes, project, prompt });
  }
  if (action !== "check" || names.length > 1) throw new Error(`see ${NPX} --help`);
  const least = values.min === undefined ? 0 : Number(values.min);
  if (!(least >= 0 && least <= 100)) throw new Error("--min is a number from 0 to 100");

  const setup = setupOf(names[0], command);
  const listed = await Promise.all(Object.entries(setup.servers).map(toolsOf));
  const all = [...setup.tools, ...listed.flat()];
  const tools = all.filter((tool) => new Policy(setup.servers[tool.server] ?? {}).allows(tool));
  if (tools.length === 0) throw new Error("the servers have no tools");
  const on = keysOf(tools);
  const off = keysOf(all.filter((tool) => !tools.includes(tool)));
  const kept = (searches: Wanted): Wanted =>
    Object.fromEntries(Object.entries(searches).filter(([key]) => on.has(key) || !off.has(key)));
  // Also the disabled tools say which server it is.
  const popular = more(all, setup.searches).map((known) => ({
    ...known,
    searches: kept(known.searches),
  }));
  const searches = Object.assign({}, kept(setup.searches), ...popular.map((own) => own.searches));
  const report = check(tools, searches, values.alone ? [] : strangers(tools, publicTools()));
  if (values.prompt) return say(prompt(report, tools) || "Every tool has searches.");
  if (values.json) say(JSON.stringify(report, undefined, 2));
  else say(print(report, tools, { file: setup.file, popular }));
  if (values.min === undefined) return 0;
  if (report.found === null) throw new Error("without searches that count, --min says nothing");
  if (100 * report.found >= least) return 0;
  console.error(`toolcue: ${(100 * report.found).toFixed(1)}% is less than ${least}%`);
  return 1;
}

main().then(
  (code) => (process.exitCode = code),
  (error: Error) => {
    console.error(`toolcue: ${error.message}`);
    process.exitCode = 2;
  },
);
