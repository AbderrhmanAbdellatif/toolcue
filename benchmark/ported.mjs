// Compares the searches of `toolcue check`, which are written again in TypeScript, with the originals.
//
//     (cd js && npm ci && npm run build)
//     git clone https://github.com/AbderrhmanAbdellatif/tool-search-benchmark ../tool-search-benchmark
//     cd benchmark
//     npm install --no-save --legacy-peer-deps ai@7.1.20 @mastra/core@1.91.0 zod@4 \
//       @strands-agents/sdk@1.30.0 @earendil-works/pi-coding-agent@1.11.0 effect@4.1.0 \
//       @opencode/codemode@2.6.7 @tanstack/ai@1.17.0 @librechat/agents@4.2.41 \
//       pi-mcp-adapter@7.0.1 ../js
//     node ported.mjs cases [DATA_DIR]         (writes cases.json, also with the data of the benchmark)
//     python3 ported.py > ported-python.json   (needs the packages of frameworks.py)
//     cargo run --release --features ratel -- cases.json ported > ported-rust.json
//     node ported.mjs                          (Node 24 or newer)
//
// The last step prints for how many texts both give the same tools in the same order. For the public
// tools that come with the check, it also keeps what the originals found, and `npm test` compares
// with that. nanobot and zeroclaw run as in tool-search-benchmark, which needs uv and Rust: the first
// with its own code, and the second, whose search is private to its crate, with a copy that was
// compared with the crate.

import { createToolSearchExtension } from "@earendil-works/pi-coding-agent";
import { KeywordToolSearchStrategy } from "@strands-agents/sdk/context-manager";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { publicTools } from "../js/dist/check/files.js";
import { SEARCHES } from "../js/dist/check/searches.js";
import { aiSdk, mastra, pi, strands } from "./originals.mjs";
import { libreChat, openCode, piMcpAdapter, qwenCode, tanStack } from "./others.mjs";
import { here } from "./shared.mjs";

const TEXTS = [
  "current stock price, share quote",
  "send an email with an attachment",
  "create bar chart from data",
  "search papers on arxiv about large language models",
  "get weather forecast for a city",
  "read PDF files",
  "take a screenshot of a web page",
  "playwright_click",
  "getWeather",
  "What are the directions from Berlin to Munich by car?",
  "delete the old notes in my folder, please",
  "list directories recursively",
  "npm package vulnerabilities",
  "add text to a slide",
  "translate",
  "trending videos",
  "v1.2 release notes",
  "don't know where the file is",
  "cancel or stop a running process",
  "hotels near the airport",
];
const OTHER_TEXTS = ["查询天气", "微博热搜榜", "طقس اليوم", "Döviz kuru nedir"];
const SETS = [
  "ots_mcp_1k_searches",
  "livemcpbench_searches",
  "livemcp_agent",
  "ots_mcp_1k",
  "itc_zh",
];
const MOST_TEXTS = 300;

/** A search as tool-search-benchmark runs it. */
const neutral =
  (folder, command, ...options) =>
  (tools, texts) => {
    const own = tools.map(({ name, own, server, description, schema }) => {
      return { name, server: server || null, tool: own, description, inputSchema: schema };
    });
    const found = execFileSync(command, options, {
      cwd: here(`../../tool-search-benchmark/searches/${folder}`),
      env: { ...process.env, NANOBOT_SKIP_WEBUI_BUILD: "1" },
      input: JSON.stringify({ tools: own, queries: texts }),
      maxBuffer: Infinity,
    });
    return JSON.parse(found);
  };

const ORIGINALS = {
  "AI SDK": aiSdk(),
  LibreChat: libreChat(),
  Mastra: mastra,
  "MCP adapter for Pi": piMcpAdapter,
  OpenCode: openCode(10),
  Pi: pi(createToolSearchExtension()),
  "Qwen Code": qwenCode,
  "Strands Agents": strands(new KeywordToolSearchStrategy()),
  "TanStack AI": tanStack,
  nanobot: neutral("nanobot", "uv", "run", "--locked", "--script", "adapter.py"),
  zeroclaw: neutral("zeroclaw", "cargo", "run", "--release", "--locked", "--quiet"),
};
/** These see one name, and the benchmark gives them the server in it. */
const ONE_NAME = [
  "AI SDK",
  "FastMCP",
  "Haystack",
  "LangChain",
  "LiveKit Agents",
  "Mastra",
  "Pydantic AI",
  "Strands Agents",
  "TanStack AI",
];

/** Tools whose names stay different in every form. */
function distinct(tools) {
  const seen = new Set();
  return tools.filter(({ server, name }) => {
    const plain = `${server ?? ""}_${name}`.replace(/\W+/g, "_").toLowerCase();
    if (seen.has(plain)) return false;
    seen.add(plain);
    return true;
  });
}

function cases(folder) {
  const own = { set: "public", tools: distinct(publicTools()), texts: [...TEXTS, ...OTHER_TEXTS] };
  const others = (folder ? SETS : []).map((set) => {
    const { tools, queries } = JSON.parse(readFileSync(`${folder}/${set}.json`, "utf8"));
    const texts = new Set(queries.flatMap(({ q }) => q.split("\n")).filter((line) => line.trim()));
    return { set, tools: distinct(tools), texts: [...texts].slice(0, MOST_TEXTS) };
  });
  return [own, ...others].map(({ set, tools, texts }) => ({
    set,
    texts,
    tools: tools.map(({ server, name, description, schema }) => ({
      server: server ?? "",
      name,
      description: description ?? "",
      schema: schema ?? {},
    })),
  }));
}

const joined = ({ server, name }) => (server ? `${server}_${name}` : name);

/** The places of the tools that the original finds for each text. */
async function original(search, { tools, texts }) {
  const names = tools.map(joined);
  const own = tools.map((tool, at) => ({ ...tool, own: tool.name, name: names[at] }));
  const places = new Map(names.map((name, at) => [name, at]));
  const found = await search(own, texts);
  return found.map((list) => list.map((name) => places.get(name)));
}

function ported(name, { tools, texts }) {
  const { over, shows } = SEARCHES.find((search) => search.name === name);
  const find = over(
    tools.map((tool) => {
      const own = ONE_NAME.includes(name) ? { server: "", name: joined(tool) } : tool;
      const description =
        name === "Strands Agents" ? tool.description || own.name : tool.description;
      return { ...tool, ...own, description, title: "", instructions: "" };
    }),
  );
  return texts.map((text) => find(text).slice(0, shows));
}

if (process.argv[2] === "cases") {
  writeFileSync(here("cases.json"), JSON.stringify(cases(process.argv[3])));
  process.exit();
}

const all = JSON.parse(readFileSync(here("cases.json"), "utf8"));
const read = (file) => JSON.parse(readFileSync(here(file), "utf8"));
const lists = { ...read("ported-python.json"), ...read("ported-rust.json") };
for (const [name, search] of Object.entries(ORIGINALS)) {
  lists[name] = [];
  for (const one of all) lists[name].push(await original(search, one));
}

console.log(`| Search | ${all.map(({ set }) => set).join(" | ")} |`);
console.log(`|---|${"---:|".repeat(all.length)}`);
const kept = {};
for (const { name, shows } of SEARCHES) {
  if (!lists[name]) continue;
  const cells = all.map((one, at) => {
    const mine = ported(name, one);
    const theirs = lists[name][at].map((found) => found.slice(0, shows));
    if (one.set === "public") kept[name] = theirs;
    const same = mine.filter((found, i) => String(found) === String(theirs[i])).length;
    return `${same} of ${mine.length}`;
  });
  console.log(`| ${name} | ${cells.join(" | ")} |`);
}
const [{ tools, texts }] = all;
const known = { tools: tools.map(({ server, name }) => `${server}/${name}`), texts, found: kept };
writeFileSync(here("../js/fixtures/originals.json"), `${JSON.stringify(known)}\n`);
