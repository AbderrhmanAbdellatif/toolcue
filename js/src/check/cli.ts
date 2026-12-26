#!/usr/bin/env node
import { parseArgs } from "node:util";
import { check, strangers } from "./check.js";
import { list, VERSION, type Server } from "./client.js";
import { definitions, publicTools, readSetup, type Setup } from "./files.js";
import { print, prompt } from "./report.js";
import type { Definition } from "./searches.js";

const HELP = `Do agents find the tools of your MCP server?

  toolcue check toolcue.json
  toolcue check https://example.com/mcp
  toolcue check -- node server.js

It lists the tools and tries searches for them in the tool searches of 18 open agents and
frameworks, among 525 tools of other servers. The file has the servers as MCP clients
write them, and what agents may search for:

  {
    "mcpServers": {"tickets": {"command": "node", "args": ["server.js"]}},
    "searches": {"create_ticket": ["report a bug", "open a support request"]}
  }

Without searches, it prints a prompt that lets a model write them.

  --min PERCENT   fail if the tools are shown less often than this
  --prompt        print only the prompt, for the tools without searches
  --alone         leave out the tools of other servers
  --json          print the result as JSON
  --version
`;

/** For `npx`, which may have to install the server first. */
const PATIENCE = 120_000;

function setupOf(target: string | undefined, command: readonly string[]): Setup {
  const only = (server: Server) => ({ servers: { "": server }, tools: [], searches: {} });
  if (command.length > 0) {
    const [program, ...args] = command;
    return only({ command: program!, args, env: process.env as Record<string, string> });
  }
  if (target === undefined) throw new Error("name a file, a URL, or a command after --");
  return /^https?:\/\//.test(target) ? only({ url: target }) : readSetup(target);
}

async function toolsOf([name, server]: [string, Server]): Promise<Definition[]> {
  try {
    const listing = await list(server, PATIENCE);
    return definitions(name || listing.name, listing);
  } catch (error) {
    throw new Error(`${name || server.url || server.command}: ${(error as Error).message}`);
  }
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
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
    },
  });
  if (values.version) return say(VERSION);
  const [action, target, ...more] = positionals;
  if (values.help || action === undefined) return say(HELP);
  if (action !== "check" || more.length > 0) throw new Error("see toolcue --help");
  const least = values.min === undefined ? 0 : Number(values.min);
  if (!(least >= 0 && least <= 100)) throw new Error("--min is a number from 0 to 100");

  const setup = setupOf(target, end < 0 ? [] : process.argv.slice(end + 1));
  const listed = await Promise.all(Object.entries(setup.servers).map(toolsOf));
  const tools = [...setup.tools, ...listed.flat()];
  if (tools.length === 0) throw new Error("the servers have no tools");
  const report = check(tools, setup.searches, values.alone ? [] : strangers(tools, publicTools()));
  if (values.prompt) return say(prompt(report, tools) || "Every tool has searches.");
  say(values.json ? JSON.stringify(report, undefined, 2) : print(report, tools, setup.file));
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
