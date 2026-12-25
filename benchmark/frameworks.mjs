// Compares toolcue with the searches that come with the AI SDK, Mastra, Strands Agents and Pi.
//
//     (cd js && npm ci && npm run build)
//     python3 benchmark/prepare.py
//     cd benchmark
//     npm install --no-save ai@7.1.20 @mastra/core@1.91.0 @strands-agents/sdk@1.30.0 zod@4 \
//       @earendil-works/pi-coding-agent@1.11.0 ../js
//     node frameworks.mjs [DATA_DIR]        (default: data, about an hour)
//     node frameworks.mjs DATA_DIR agent    (only the searches that a model wrote, a few minutes)
//
// All four run their own code: `toolSearch()` in a `generateText` call whose model only
// repeats the requests, `ToolSearchProcessor`, `KeywordToolSearchStrategy`, and the extension
// behind `tool_search`. toolcue takes the place of the first in `toolSearch({ search })`, which
// gives it the names and descriptions of the tools and not their parameters, of the third as a
// `searchStrategy`, and of the last as an extension.

import { createToolSearchExtension } from "@earendil-works/pi-coding-agent";
import { createTool } from "@mastra/core/tools";
import { ToolSearchProcessor } from "@mastra/core/processors";
import { tool as strandsTool } from "@strands-agents/sdk";
import { KeywordToolSearchStrategy } from "@strands-agents/sdk/context-manager";
import { generateText, isStepCount, jsonSchema, tool, toolSearch } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Index } from "toolcue";
import { search } from "toolcue/ai";
import toolcue from "toolcue/pi";
import { searchStrategy } from "toolcue/strands";
import { z } from "zod";

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const folder = process.argv[2] ?? here("data");
const FILLERS = new Set(readFileSync(here("fillers.txt"), "utf8").split(/\s+/));
const SENTENCES = [
  "ots_mcp_1k",
  "livemcpbench",
  "toolret_toolbench",
  "toolret_apibank",
  "toolret_toolink",
  "toolret_gorilla",
  "bfcl_live",
  "seal_test",
  "metatool_multi",
];
const LANGUAGES = ["acebench_zh", "itc_zh", "arabic_test"];
const WRITTEN = ["ots_mcp_1k_searches", "livemcpbench_searches", "itc_all_searches"];
/** Two of the datasets have tools called "search". */
const SEARCH = "find_tools_for_the_benchmark";
const AT_ONCE = 100;

function load(name) {
  const { tools, queries } = JSON.parse(readFileSync(`${folder}/${name}.json`, "utf8"));
  const clean = (text) => text.replace(/[^\p{L}\p{N}_.-]+/gu, "_").replace(/^_+|_+$/g, "");
  const seen = new Set();
  const names = tools.map((t, at) => {
    const name = clean(t.server ? `${t.server}_${t.name}` : t.name) || "tool";
    const unique = seen.has(name) ? `${name}_${at}` : name;
    seen.add(unique);
    return unique;
  });
  return {
    tools: tools.map(({ name, server, ...rest }, at) => ({
      ...rest,
      name: names[at],
      own: clean(name) || "tool",
      server: server && clean(server),
    })),
    requests: queries.map(({ q, gold, first, request }) => ({
      text: q,
      first,
      original: request,
      needed: gold.map((same) => new Set(same.map((at) => names[at]))),
    })),
  };
}

function withoutFillers(text) {
  const words = text.match(/[\p{L}\p{N}_]+/gu) ?? [];
  return words.filter((word) => !FILLERS.has(word.toLowerCase())).join(" ") || text;
}

function aiSdk(options) {
  return async (tools, texts) => {
    const inputSchema = jsonSchema({ type: "object", properties: {} });
    const deferred = tools.map(({ name, description }) => [
      name,
      tool({ description, deferLoading: true, inputSchema, execute: async () => "" }),
    ]);
    const found = [];
    for (let at = 0; at < texts.length; at += AT_ONCE) {
      const content = texts.slice(at, at + AT_ONCE).map((query, at) => ({
        type: "tool-call",
        toolCallId: String(at),
        toolName: SEARCH,
        input: JSON.stringify({ query }),
      }));
      const answer = {
        content,
        finishReason: { unified: "tool-calls", raw: undefined },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      };
      const { steps } = await generateText({
        model: new MockLanguageModelV4({ doGenerate: answer }),
        tools: { ...Object.fromEntries(deferred), [SEARCH]: toolSearch(options) },
        stopWhen: isStepCount(1),
        prompt: "-",
      });
      const results = new Map(steps[0].toolResults.map((r) => [r.toolCallId, r.output.tools]));
      for (const { toolCallId } of content) {
        found.push(results.get(toolCallId).map(({ name }) => name));
      }
    }
    return found;
  };
}

async function mastra(tools, texts) {
  const inputSchema = z.object({});
  const own = tools.map(({ name, description }) => [
    name,
    createTool({ id: name, description, inputSchema, execute: async () => "" }),
  ]);
  const processor = new ToolSearchProcessor({ tools: Object.fromEntries(own) });
  const found = [];
  for (const text of texts) {
    const hits = await processor.searchTools(processor.staticCatalog, text);
    found.push(hits.map(({ name }) => name));
  }
  return found;
}

function strands(strategy) {
  return async (tools, texts) => {
    const own = tools.map(({ name, description, schema }) =>
      strandsTool({
        name,
        description: description || name,
        inputSchema: { type: "object", properties: schema?.properties ?? {} },
        callback: () => "",
      }),
    );
    const found = [];
    for (const query of texts) {
      const hits = await strategy.search({ query, tools: own, limit: 5 });
      found.push(hits.map(({ name }) => name));
    }
    return found;
  };
}

/** The `tool_search` of an extension, in a session of Pi whose tools are all deferred. */
function pi(extension, limit) {
  return async (tools, texts) => {
    const names = new Map();
    const deferred = tools.map(({ name, own, server, description, schema }, at) => {
      const namespace = server ? { name: `mcp__${server}` } : undefined;
      const plain = server ? `mcp__${server}__${own}` : own;
      const full = names.has(plain) ? `${plain}_${at}` : plain;
      names.set(full, name);
      return { name: full, description, parameters: schema ?? {}, exposure: "deferred", namespace };
    });
    let tool_search;
    extension({
      getAllTools: () => deferred,
      getActiveTools: () => [],
      setActiveTools() {},
      registerTool: (tool) => (tool_search = tool),
    });
    const found = [];
    for (const query of texts) {
      const { details } = await tool_search.execute("", { query, limit });
      found.push(details.loaded.map((name) => names.get(name)));
    }
    return found;
  };
}

const METHODS = {
  "AI SDK, `toolSearch()`": aiSdk(),
  "Mastra, `ToolSearchProcessor`": mastra,
  "Strands Agents, `KeywordToolSearchStrategy`": strands(new KeywordToolSearchStrategy()),
  "Pi, `tool_search`": pi(createToolSearchExtension()),
  "AI SDK with toolcue": aiSdk({ search }),
  "Strands Agents with toolcue": strands(searchStrategy),
  "Pi with toolcue": pi(toolcue),
};

function complete(found, needed, places = 5) {
  const left = [...needed];
  for (const name of found.slice(0, places)) {
    const match = left.findIndex((same) => same.has(name));
    if (match >= 0) left.splice(match, 1);
  }
  return left.length === 0;
}

const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

/** Takes each line as a search of its own, and first the best result of each. The others need this. */
async function inTurns(method, tools, texts) {
  const lines = texts.map((text) => text.split("\n").filter(Boolean));
  const found = await method(tools, lines.flat());
  return lines.map((own) => {
    const lists = found.splice(0, own.length);
    const ranks = [...Array(Math.max(0, ...lists.map((list) => list.length))).keys()];
    return [...new Set(ranks.flatMap((at) => lists.map((list) => list[at])))].filter(Boolean);
  });
}

const share = (found, requests) =>
  100 * mean(found.map((names, at) => Number(complete(names, requests[at].needed))));

/** The requests themselves, and the searches that a model wrote for them. */
async function written() {
  const rows = Object.keys(METHODS).map((name) => [name]);
  for (const name of WRITTEN) {
    const { tools, requests } = load(name);
    for (const row of rows) {
      const method = METHODS[row[0]];
      const lines = requests.map(({ text }) => text);
      const before = await method(
        tools,
        requests.map(({ original }) => original),
      );
      const after = row[0].includes("toolcue")
        ? await method(tools, lines)
        : await inTurns(method, tools, lines);
      row.push([before, after].map((found) => share(found, requests).toFixed(1)).join(" → "));
    }
  }
  console.log(
    "\n### The request itself → what a model searched for: every needed tool in the first 5, % of requests\n",
  );
  console.log(`| Search | ${WRITTEN.join(" | ")} |\n|---|${"---:|".repeat(WRITTEN.length)}`);
  for (const row of rows) console.log(`| ${row.join(" | ")} |`);
}

async function report(title, names, rewrite = (text) => text) {
  const rows = Object.keys(METHODS).map((method) => [method]);
  for (const name of names) {
    const { tools, requests } = load(name);
    const texts = requests.map(({ text }) => rewrite(text));
    for (const row of rows) {
      row.push(share(await METHODS[row[0]](tools, texts), requests));
    }
  }
  const heads = ["Search", ...names];
  if (names.length > 6) {
    heads.push("Mean of the first 6", "Mean");
    for (const row of rows) row.push(mean(row.slice(1, 7)), mean(row.slice(1, names.length + 1)));
  }
  console.log(`\n### ${title}: every needed tool in the first 5, % of requests\n`);
  console.log(`| ${heads.join(" | ")} |\n|---|${"---:|".repeat(heads.length - 1)}`);
  for (const [method, ...values] of rows) {
    console.log(`| ${method} | ${values.map((value) => value.toFixed(1)).join(" | ")} |`);
  }
}

/** The searches of an agent that LiveMCPBench recorded: do they find a tool that the task needs? */
async function recorded() {
  const { tools, requests } = load("livemcp_agent");
  const starts = requests.filter(({ first }) => first).length;
  console.log("\n### A recorded agent: searches that found a tool which the task needs, %\n");
  console.log(
    `| Search | First search of ${starts} tasks, first place | First 3 | ` +
      `All ${requests.length} searches, first place | First 3 |\n|---|---:|---:|---:|---:|`,
  );
  for (const [name, method] of Object.entries(METHODS)) {
    const found = await method(
      tools,
      requests.map(({ text }) => text),
    );
    const hit = (firstOnly, places) => {
      const some = requests.map((request, at) => [request, found[at]]);
      const hits = some
        .filter(([{ first }]) => first || !firstOnly)
        .map(([{ needed }, names]) => names.slice(0, places).some((name) => needed[0].has(name)));
      return (100 * mean(hits.map(Number))).toFixed(1);
    };
    const cells = [hit(true, 1), hit(true, 3), hit(false, 1), hit(false, 3)];
    console.log(`| ${name} | ${cells.join(" | ")} |`);
  }
}

/** What the searches for Pi add to the context when the model does not say how many tools it wants. */
async function context() {
  const names = ["ots_mcp_1k", "livemcpbench"];
  console.log(
    "\n### What Pi loads: every needed tool found, % of requests, and tokens per search\n",
  );
  console.log(`| Search | ${names.map((name) => `${name} | Tokens`).join(" | ")} |`);
  console.log("|---|---:|---:|---:|---:|");
  for (const [title, rewrite, kind] of [
    ["", (text) => text, ""],
    [", without filler words", withoutFillers, ""],
    [", a model's searches", (text) => text, "_searches"],
  ]) {
    for (const method of ["Pi, `tool_search`", "Pi with toolcue"]) {
      const cells = [method + title];
      for (const name of names) {
        const { tools, requests } = load(name + kind);
        const tokens = new Map(
          tools.map(({ name, description, schema }) => [
            name,
            JSON.stringify({ name, description, input_schema: schema }).length / 4,
          ]),
        );
        const loaded = await METHODS[method](
          tools,
          requests.map(({ text }) => rewrite(text)),
        );
        const all = loaded.map((names, at) => complete(names, requests[at].needed, names.length));
        const sizes = loaded.map((names) => names.reduce((sum, name) => sum + tokens.get(name), 0));
        cells.push((100 * mean(all.map(Number))).toFixed(1), Math.round(mean(sizes)));
      }
      console.log(`| ${cells.join(" | ")} |`);
    }
  }
}

function median(runs, work) {
  const times = Array.from({ length: runs }, () => {
    const start = performance.now();
    work();
    return performance.now() - start;
  });
  return 1000 * times.sort((a, b) => a - b)[runs >> 1];
}

function speed() {
  const { tools, queries } = JSON.parse(readFileSync(`${folder}/toolret_toolbench.json`, "utf8"));
  const short = [
    "get current weather",
    "create calendar event",
    "search flights",
    "send email message",
    "list open issues",
  ];
  const long = queries.slice(0, 50).map(({ q }) => q);
  console.log("\n### Speed of the npm package, median, microseconds\n");
  console.log("| Tools | Build the index | Search, 3 words | Search, full question |");
  console.log("|---:|---:|---:|---:|");
  for (const size of [100, 1_000, 10_000]) {
    const some = tools
      .slice(0, size)
      .map(({ schema, ...tool }) => ({ ...tool, parameters: schema }));
    let index;
    const built = median(9, () => {
      index = new Index();
      index.add(some);
    });
    const each = (texts) =>
      median(100, () => texts.forEach((text) => index.search(text, 10))) / texts.length;
    const cells = [size, built, each(short), each(long)];
    console.log(`| ${cells.map((cell) => cell.toFixed(0)).join(" | ")} |`);
  }
}

await recorded();
await written();
if (process.argv[3] !== "agent") {
  speed();
  await context();
  await report("Other languages", LANGUAGES);
  await report("Requests as they are", SENTENCES);
  await report("Requests without filler words", SENTENCES, withoutFillers);
}
