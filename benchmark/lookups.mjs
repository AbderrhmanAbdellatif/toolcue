// What more results, whole servers and smaller catalogs change, with toolcue and OpenCode.
//
// Install as for `agents.mjs`, prepare the data once for each model that wrote searches, and
// name the folders. The numbers are means over them.
//
//     python3 prepare.py data
//     TOOLCUE_SEARCHES=searches-claude-sonnet-5-6.json python3 prepare.py data-sonnet
//     TOOLCUE_SEARCHES=searches-claude-haiku-5-5.json python3 prepare.py data-haiku
//     node lookups.mjs data data-sonnet data-haiku            (Node 24 or newer, 15 minutes)

import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { Index } from "toolcue";
import { openCode } from "./others.mjs";
import { complete, inTurns, load, mean } from "./shared.mjs";

const PLACES = [5, 10, 20];
const SIZES = [50, 100, 250, 500, 1_000];
const DRAWS = 3;
const SEARCHES = {
  toolcue,
  OpenCode: (tools, texts) => inTurns(openCode(Math.max(...PLACES)), tools, texts),
};
const names = Object.keys(SEARCHES);

if (isMainThread) {
  const folders = process.argv.length > 2 ? process.argv.slice(2) : ["data"];
  await moreTools(folders);
  await catalogSizes(folders);
} else {
  parentPort.postMessage(await drawn(workerData));
}

async function toolcue(tools, texts) {
  const index = new Index();
  const own = new Map();
  for (const tool of tools) {
    const server = tool.server ?? "";
    const name = own.has(`${server}\n${tool.own}`) ? tool.name : tool.own;
    own.set(`${server}\n${name}`, tool.name);
    index.add({ name, description: tool.description, inputSchema: tool.schema }, server);
  }
  return texts.map((text) =>
    index
      .searchAll(text, Math.max(...PLACES))
      .map(({ server, name }) => own.get(`${server}\n${name}`)),
  );
}

function table(title, heads, rows) {
  const line = (cells) => `| ${cells.join(" | ")} |`;
  const rule = heads.map((_, at) => (at ? "---:" : "---"));
  console.log(`\n### ${title}\n\n${[heads, rule, ...rows].map(line).join("\n")}`);
}

function percent(values) {
  return (100 * mean(values)).toFixed(1);
}

/** An agent that loads more results, or every tool of the servers that the results come from. */
async function moreTools(folders) {
  const choices = {
    "First 5": (found) => found.slice(0, 5),
    "First 10": (found) => found.slice(0, 10),
    "First 20": (found) => found.slice(0, 20),
    "Servers of the first 3": (found, siblings) => found.slice(0, 3).flatMap(siblings),
    "Servers of the first 5": (found, siblings) => found.slice(0, 5).flatMap(siblings),
  };
  const loaded = [];
  for (const folder of folders) {
    const { tools, requests } = load("livemcpbench_searches", folder);
    const server = new Map(tools.map((tool) => [tool.name, tool.server]));
    const siblings = (name) =>
      tools.filter((tool) => tool.server === server.get(name)).map((tool) => tool.name);
    const tokens = new Map(
      tools.map(({ name, own, description, schema }) => [
        name,
        JSON.stringify({ name: own, description, inputSchema: schema }).length / 4,
      ]),
    );
    const texts = requests.map(({ text }) => text);
    for (const [name, method] of Object.entries(SEARCHES)) {
      const found = await method(tools, texts);
      for (const [choice, choose] of Object.entries(choices)) {
        found.forEach((results, at) => {
          const own = [...new Set(choose(results, siblings))];
          const size = own.reduce((sum, tool) => sum + tokens.get(tool), 0);
          const all = Number(complete(own, requests[at].needed, own.length));
          loaded.push({ name, choice, all, count: own.length, size });
        });
      }
    }
  }
  const rows = Object.keys(choices).map((choice) => [
    choice,
    ...names.flatMap((name) => {
      const some = loaded.filter((one) => one.name === name && one.choice === choice);
      return [
        percent(some.map(({ all }) => all)),
        mean(some.map(({ count }) => count)).toFixed(1),
        mean(some.map(({ size }) => size)).toFixed(0),
      ];
    }),
  ]);
  const heads = ["Loaded", ...names.flatMap((name) => [name, "Tools", "Tokens"])];
  table("LiveMCPBench: more tools, or whole servers", heads, rows);
}

/** Catalogs of other sizes, with the tools that a request needs and others drawn at random. */
async function catalogSizes(folders) {
  const rows = [];
  for (const size of SIZES) {
    const runs = [];
    for (const folder of folders) runs.push(...(await inThread({ folder, size })));
    const cells = PLACES.flatMap((places) =>
      names.map((name) =>
        percent(runs.filter((r) => r.name === name && r.places === places).map((r) => r.all)),
      ),
    );
    rows.push([size.toLocaleString("en"), ...cells]);
  }
  const heads = PLACES.flatMap((places) => names.map((name) => `${name}, first ${places}`));
  table("OTS-MCP-1k: every needed tool, by size of the catalog", ["Tools", ...heads], rows);
}

/** Each size in a thread, because the memory of so many catalogs is free only after its end. */
function inThread(work) {
  return new Promise((resolve, reject) => {
    const thread = new Worker(new URL(import.meta.url), { workerData: work });
    thread.on("message", resolve).on("error", reject);
  });
}

async function drawn({ folder, size }) {
  const { tools, requests } = load("ots_mcp_1k_searches", folder);
  const runs = [];
  const run = async (catalog, some) => {
    const texts = some.map(({ text }) => text);
    for (const [name, method] of Object.entries(SEARCHES)) {
      const found = await method(catalog, texts);
      for (const [at, { needed }] of some.entries()) {
        for (const places of PLACES) {
          runs.push({ name, places, all: Number(complete(found[at], needed, places)) });
        }
      }
    }
  };
  if (size >= tools.length) {
    await run(tools, requests);
    return runs;
  }
  let state = 1;
  const random = (below) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
  for (let again = 0; again < DRAWS; again++) {
    for (const request of requests) {
      const isNeeded = ({ name }) => request.needed.some((same) => same.has(name));
      const catalog = tools.filter(isNeeded);
      const others = tools.filter((tool) => !isNeeded(tool));
      while (catalog.length < size) catalog.push(...others.splice(random(others.length), 1));
      await run(catalog, [request]);
    }
  }
  return runs;
}
