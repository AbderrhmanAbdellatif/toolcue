// The tool searches of five more agents and libraries, for `agents.mjs` and `lookups.mjs`.
//
// All but Qwen Code run their own code: `search()` in the code mode of OpenCode,
// `searchLazyTools()`, `performLocalSearch()`, and `scoreToolMatch()` of the adapter that
// brings MCP to Pi. The search of Qwen Code cannot be called alone, so its rule is repeated
// here from https://github.com/QwenLM/qwen-code/blob/798adc2/packages/core/src/tools/tool-search.ts.

import { performLocalSearch } from "@librechat/agents";
import { CodeMode, Tool } from "@opencode/codemode";
import { searchLazyTools } from "@tanstack/ai";
import { Effect } from "effect";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { toolSearch } from "toolcue/tanstack";
import { here } from "./shared.mjs";

/** The names of the tools in the form that an agent gives them, each once. */
function named(tools, form) {
  const names = new Map();
  for (const tool of tools) {
    const name = form(tool.own, tool.server);
    names.set(names.has(name) ? form(tool.name, tool.server) : name, tool);
  }
  return names;
}

export function openCode(limit) {
  return async (tools, texts) => {
    const dots = (name) => name.split(".").filter(Boolean).join(".") || "tool";
    const own = named(tools, (name, server) => [server, name].filter(Boolean).map(dots).join("."));
    const part = (name) =>
      /^[A-Za-z_$][\w$]*$/.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`;
    const paths = new Map(
      [...own].map(([name, tool]) => [`tools${name.split(".").map(part).join("")}`, tool.name]),
    );
    const execute = () => Effect.succeed({});
    const definitions = [...own].map(([name, { description, schema }]) => [
      name,
      Tool.make({ description: description ?? "", input: schema ?? { type: "object" }, execute }),
    ]);
    const runtime = CodeMode.make({ tools: Object.fromEntries(definitions) });
    const found = [];
    for (const query of texts) {
      const program = `return await search(${JSON.stringify({ query, limit })})`;
      const { ok, value, error } = await Effect.runPromise(runtime.execute(program));
      if (!ok) throw new Error(JSON.stringify(error));
      found.push(value.items.map(({ path }) => paths.get(path)));
    }
    return found;
  };
}

export async function tanStack(tools, texts) {
  const own = tools.map(({ name, description }) => ({ name, description: description ?? "" }));
  return texts.map((text) => searchLazyTools(own, text).map(({ name }) => name));
}

export async function tanStackWithToolcue(tools, texts) {
  const own = tools.map(({ name, description, schema }) => ({
    name,
    description: description ?? "",
    inputSchema: schema,
  }));
  const [search] = toolSearch(own).onConfig({}, { messages: [], tools: [] }).tools;
  return texts.map((query) => search.execute({ query }).loaded);
}

/** `minCoverage` 0 turns off the rule that holds back tools with too few words of the search. */
export function libreChat(minCoverage) {
  return async (tools, texts) => {
    const own = named(tools, (name, server) => (server ? `${name}_mcp_${server}` : name));
    const definitions = [...own].map(([name, { description, schema }]) => ({
      name,
      description: description ?? "",
      parameters: schema,
    }));
    const fields = ["name", "description"];
    return texts.map((text) => {
      const answer = performLocalSearch(definitions, text, fields, 5, minCoverage);
      return answer.tool_references.map(({ tool_name }) => own.get(tool_name).name);
    });
  };
}

/** The adapter is published as TypeScript, which Node does not run inside of `node_modules`. */
export async function piMcpAdapter(tools, texts) {
  const folder = mkdtempSync(here("pi-mcp-adapter-"));
  cpSync(here("node_modules/pi-mcp-adapter"), folder, { recursive: true });
  const { scoreToolMatch } = await import(join(folder, "search-ranking.ts"));
  rmSync(folder, { recursive: true });
  const own = tools.map(({ name, own, server, description }) => ({
    server: server ?? "tools",
    tool: { name, originalName: own, description: description ?? "" },
  }));
  return texts.map((text) =>
    best(
      own.map(({ tool, server }) => [tool.name, scoreToolMatch(tool, server, text) ?? 0]),
      12,
    ),
  );
}
const STOP_WORDS = new Set(
  (
    "a an and are at be can could did do does for from how i in is it me my of on or please should " +
    "that the these this those to was were what which with would you"
  ).split(" "),
);
const ENDINGS = ["cancel", "clear", "delete", "remove", "stop"];

export const qwenCode = async (tools, texts) => texts.map(qwenSearch(tools));

export function qwenSearch(tools) {
  const own = tools.map(({ name, own, server, description }) => ({
    name,
    title: (server ? `mcp__${server}__${own}` : own).toLowerCase(),
    description: (description ?? "").toLowerCase(),
  }));
  return (text) => {
    const words = text
      .toLowerCase()
      .split(/\s+/g)
      .map((word) => word.replace(/^[^\p{L}\p{N}_.+#-]+|[^\p{L}\p{N}_.+#-]+$/gu, ""))
      .filter((word) => word.length > 1 && !STOP_WORDS.has(word));
    const score = ({ title, description }) => {
      let total = 0;
      for (const word of words) {
        const same = ENDINGS.includes(word) ? ENDINGS : [word];
        const ends = same.some(
          (w) => title === w || title.endsWith(`_${w}`) || title.endsWith(`.${w}`),
        );
        if (ends) total += 12;
        else if (same.some((w) => title.includes(w))) total += 6;
        if (same.some((w) => description.includes(w))) total += 2;
        if (same.some((w) => w !== word && title.includes(w))) total += 6;
      }
      return total;
    };
    return best(
      own.map((tool) => [tool.name, score(tool)]),
      5,
    );
  };
}

function best(scored, limit) {
  return scored
    .filter(([, score]) => score > 0)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .slice(0, limit)
    .map(([name]) => name);
}
