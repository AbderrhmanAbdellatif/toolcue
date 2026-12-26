// How long the tool searches of the JavaScript projects take.
//
//     (cd js && npm ci && npm run build)
//     python3 benchmark/prepare.py
//     cd benchmark
//     npm install --no-save --legacy-peer-deps ai@7.1.20 @mastra/core@1.91.0 zod@4 \
//       @strands-agents/sdk@1.30.0 @modelcontextprotocol/client@2.0.0 \
//       @earendil-works/pi-coding-agent@1.11.0 @tanstack/ai@1.16.0 @opencode/codemode@2.6.7 \
//       effect@4.1.0 @librechat/agents@4.2.41 pi-mcp-adapter@7.0.1 ../js
//     node speed.mjs [DATA_DIR]        (Node 24 or newer, default: data, about 40 minutes)
//
// Each search starts in a process of its own, like an agent that somebody has just opened. The
// tools are there in the form that the project wants, and the clock runs until the first result.
// So the first search includes the index, if there is one, and code that never ran before. Then
// comes the mean of the searches after it, once all of them have run. The searches are the lines
// that Claude Opus 5.6 wrote for OTS-MCP-1k.

import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { folder, here, load } from "./shared.mjs";

const RUNS = 3;
const SIZES = { 1_000: "ots_mcp_1k", 10_000: "toolret_toolbench" };
const LINES = 100;
const plain = { type: "object", properties: {} };

/** Each takes the tools and returns what starts a search. This gives the function that searches. */
const SEARCHES = {
  async toolcue(tools) {
    const { Index } = await import("toolcue");
    const own = tools.map(({ name, description, schema }) => ({
      name,
      description,
      inputSchema: schema,
    }));
    return () => {
      const index = new Index();
      index.add(own);
      return (text) => index.search(text, 5);
    };
  },

  async "AI SDK"(tools) {
    const { generateText, isStepCount, jsonSchema, tool, toolSearch } = await import("ai");
    const { MockLanguageModelV4 } = await import("ai/test");
    const own = tools.map(({ name, description }) => [
      name,
      tool({ description, deferLoading: true, inputSchema: jsonSchema(plain), execute: () => "" }),
    ]);
    const run = (search) => async (query) => {
      const call = { toolCallId: "1", toolName: "find_a_tool", input: JSON.stringify({ query }) };
      const model = new MockLanguageModelV4({
        doGenerate: {
          content: [{ type: "tool-call", ...call }],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        },
      });
      const all = { ...Object.fromEntries(own), find_a_tool: search };
      const { steps } = await generateText({
        model,
        tools: all,
        stopWhen: isStepCount(1),
        prompt: "-",
      });
      return steps[0].toolResults[0].output.tools;
    };
    // What the step takes without a search is not counted.
    const other = run(toolSearch({ search: () => [] }));
    await other("warm up");
    return Object.assign(() => run(toolSearch()), { other });
  },

  async Mastra(tools) {
    const { createTool } = await import("@mastra/core/tools");
    const { ToolSearchProcessor } = await import("@mastra/core/processors");
    const { z } = await import("zod");
    const own = tools.map(({ name, description }) => [
      name,
      createTool({
        id: name,
        description,
        inputSchema: z.object({}),
        execute: async () => "",
      }),
    ]);
    return () => {
      const processor = new ToolSearchProcessor({ tools: Object.fromEntries(own) });
      return (text) => processor.searchTools(processor.staticCatalog, text);
    };
  },

  async "Strands Agents"(tools) {
    const { tool } = await import("@strands-agents/sdk");
    const { KeywordToolSearchStrategy } = await import("@strands-agents/sdk/context-manager");
    const own = tools.map(({ name, description, schema }) =>
      tool({
        name,
        description: description || name,
        inputSchema: { ...plain, properties: schema?.properties ?? {} },
        callback: () => "",
      }),
    );
    return () => {
      const strategy = new KeywordToolSearchStrategy();
      return (query) => strategy.search({ query, tools: own, limit: 5 });
    };
  },

  async Pi(tools) {
    const { createToolSearchExtension } = await import("@earendil-works/pi-coding-agent");
    const own = tools.map(({ name, description, schema }) => ({
      name,
      description,
      parameters: schema ?? {},
      exposure: "deferred",
    }));
    return () => {
      let search;
      createToolSearchExtension()({
        getAllTools: () => own,
        getActiveTools: () => [],
        setActiveTools() {},
        registerTool: (tool) => (search = tool),
      });
      return (query) => search.execute("", { query, limit: 5 });
    };
  },

  async "OpenCode, code mode"(tools) {
    const { CodeMode, Tool } = await import("@opencode/codemode");
    const { Effect } = await import("effect");
    const own = tools.map(({ name, description, schema }) => [
      name.replaceAll(".", "_"), // It takes a dot for the end of the name of a server.
      Tool.make({
        description: description ?? "",
        input: schema ?? plain,
        execute: () => Effect.succeed({}),
      }),
    ]);
    return () => {
      const runtime = CodeMode.make({ tools: Object.fromEntries(own) });
      return (query) => {
        const program = `return await search(${JSON.stringify({ query, limit: 5 })})`;
        return Effect.runPromise(runtime.execute(program));
      };
    };
  },

  async "TanStack AI"(tools) {
    const { searchLazyTools } = await import("@tanstack/ai");
    const own = tools.map(({ name, description }) => ({ name, description: description ?? "" }));
    return () => (text) => searchLazyTools(own, text);
  },

  async LibreChat(tools) {
    const { performLocalSearch } = await import("@librechat/agents");
    const own = tools.map(({ name, description, schema }) => ({
      name,
      description: description ?? "",
      parameters: schema,
    }));
    return () => (text) => performLocalSearch(own, text, ["name", "description"], 5);
  },

  async "Qwen Code"(tools) {
    const { qwenSearch } = await import("./others.mjs");
    return () => qwenSearch(tools);
  },

  async "MCP adapter for Pi"(tools) {
    const copy = mkdtempSync(here("pi-mcp-adapter-"));
    cpSync(here("node_modules/pi-mcp-adapter"), copy, { recursive: true });
    const { scoreToolMatch } = await import(join(copy, "search-ranking.ts"));
    rmSync(copy, { recursive: true });
    const own = tools.map(({ name, own, server, description }) => ({
      server: server ?? "tools",
      tool: { name, originalName: own, description: description ?? "" },
    }));
    return () => (text) => {
      const scored = own.map(({ tool, server }) => [scoreToolMatch(tool, server, text) ?? 0, tool]);
      return scored.sort(([a], [b]) => b - a).slice(0, 5);
    };
  },
};

async function measure(name, size) {
  const tools = load(SIZES[size]).tools.slice(0, size);
  const texts = load("ots_mcp_1k_searches").requests.flatMap(({ text }) => text.split("\n"));
  const lines = texts.filter(Boolean).slice(0, LINES);
  const start = await SEARCHES[name](tools);
  const time = async (work) => {
    const begin = performance.now();
    await work();
    return performance.now() - begin;
  };
  const all = async (search) => {
    for (const line of lines) await search(line);
  };
  let search;
  const first = await time(async () => {
    search = start();
    await search(lines[0]);
  });
  await all(search);
  const next = await time(() => all(search));
  const other = start.other ? [await time(() => start.other(lines[0])), 0] : [0, 0];
  if (start.other) {
    await all(start.other);
    other[1] = await time(() => all(start.other));
  }
  return [first - other[0], (next - other[1]) / lines.length];
}

const median = (values) => values.sort((a, b) => a - b)[values.length >> 1];
const short = (ms) => (ms < 1 ? ms.toPrecision(2) : ms.toFixed(ms < 10 ? 1 : 0));

const [name, size] = process.argv.slice(3);
if (name) {
  console.log(JSON.stringify(await measure(name, Number(size))));
} else {
  const head = Object.keys(SIZES).flatMap((size) => [`${size} tools: first search`, "each other"]);
  console.log(
    `| Search, in milliseconds | ${head.join(" | ")} |\n|---|${"---:|".repeat(head.length)}`,
  );
  for (const name of Object.keys(SEARCHES)) {
    const cells = Object.keys(SIZES).flatMap((size) => {
      const own = [fileURLToPath(import.meta.url), folder, name, size];
      const run = () =>
        JSON.parse(
          execFileSync(process.execPath, own, { encoding: "utf8" }).trim().split("\n").at(-1),
        );
      const runs = Array.from({ length: RUNS }, run);
      return [0, 1].map((at) => short(median(runs.map((times) => times[at]))));
    });
    console.log(`| ${[name, ...cells].join(" | ")} |`);
  }
}
