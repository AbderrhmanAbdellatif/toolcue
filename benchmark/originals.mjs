// The code of the AI SDK, Mastra, Strands Agents and Pi that searches tools, ready to be called with
// the tools and the texts of a dataset, for `frameworks.mjs` and `ported.mjs`.

import { createTool } from "@mastra/core/tools";
import { ToolSearchProcessor } from "@mastra/core/processors";
import { tool as strandsTool } from "@strands-agents/sdk";
import { generateText, isStepCount, jsonSchema, tool, toolSearch } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";

/** Two of the datasets have tools called "search". */
const SEARCH = "find_tools_for_the_benchmark";
const AT_ONCE = 100;

export function aiSdk(options) {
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

export async function mastra(tools, texts) {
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

export function strands(strategy) {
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
export function pi(extension, limit) {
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
