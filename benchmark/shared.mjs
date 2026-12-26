// What the comparisons with other searches have in common: the data and the tables.

import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The server that a file with searches can start, if it says how. */
export function started(file) {
  const [server] = Object.entries(JSON.parse(readFileSync(file, "utf8")).mcpServers ?? {});
  return server && { name: server[0], ...server[1], env: { ...process.env, ...server[1].env } };
}

export const here = (name) => fileURLToPath(new URL(name, import.meta.url));
export const folder = process.argv[2] ?? here("data");
const FILLERS = new Set(readFileSync(here("fillers.txt"), "utf8").split(/\s+/));
export const SENTENCES = [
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
export const LANGUAGES = ["acebench_zh", "itc_zh", "arabic_test"];
const WRITTEN = ["ots_mcp_1k_searches", "livemcpbench_searches", "itc_all_searches"];

export function load(name, from = folder) {
  const { tools, queries } = JSON.parse(readFileSync(`${from}/${name}.json`, "utf8"));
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

export function withoutFillers(text) {
  const words = text.match(/[\p{L}\p{N}_]+/gu) ?? [];
  return words.filter((word) => !FILLERS.has(word.toLowerCase())).join(" ") || text;
}

export function complete(found, needed, places = 5) {
  const left = [...needed];
  for (const name of found.slice(0, places)) {
    const match = left.findIndex((same) => same.has(name));
    if (match >= 0) left.splice(match, 1);
  }
  return left.length === 0;
}

export const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

/** 95% of the means of random draws are between these two. */
export function interval(values) {
  let seed = 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const draw = () => mean(values.map(() => values[Math.floor(random() * values.length)]));
  const means = Array.from({ length: 4000 }, draw).sort((a, b) => a - b);
  return [means[100], means[3899]];
}

/** Takes each line as a search of its own, and first the best result of each. The others need this. */
export async function inTurns(method, tools, texts) {
  const lines = texts.map((text) => text.split("\n").filter(Boolean));
  const found = await method(tools, lines.flat());
  return lines.map((own) => {
    const lists = found.splice(0, own.length);
    const ranks = [...Array(Math.max(0, ...lists.map((list) => list.length))).keys()];
    return [...new Set(ranks.flatMap((at) => lists.map((list) => list[at])))].filter(Boolean);
  });
}

const outcomes = (found, requests) =>
  found.map((names, at) => Number(complete(names, requests[at].needed)));
const share = (found, requests) => 100 * mean(outcomes(found, requests));

/** Adds the outcome of each task to the file that `TOOLCUE_DETAILS` names. */
function keep(search, set, hits) {
  const file = process.env.TOOLCUE_DETAILS;
  if (file) appendFileSync(file, `${JSON.stringify({ search, set, hits })}\n`);
}

/** The requests themselves, and the searches that a model wrote for them. */
export async function written(methods) {
  const rows = Object.keys(methods).map((name) => [name]);
  for (const name of WRITTEN) {
    const { tools, requests } = load(name);
    for (const row of rows) {
      const method = methods[row[0]];
      const lines = requests.map(({ text }) => text);
      const before = await method(
        tools,
        requests.map(({ original }) => original),
      );
      const after = row[0].includes("toolcue")
        ? await method(tools, lines)
        : await inTurns(method, tools, lines);
      keep(row[0], `${name}, request`, outcomes(before, requests));
      keep(row[0], name, outcomes(after, requests));
      row.push([before, after].map((found) => share(found, requests).toFixed(1)).join(" → "));
    }
  }
  console.log(
    "\n### The request itself → what a model searched for: every needed tool in the first 5, % of requests\n",
  );
  console.log(`| Search | ${WRITTEN.join(" | ")} |\n|---|${"---:|".repeat(WRITTEN.length)}`);
  for (const row of rows) console.log(`| ${row.join(" | ")} |`);
}

export async function report(methods, title, names, rewrite = (text) => text) {
  const rows = Object.keys(methods).map((method) => [method]);
  for (const name of names) {
    const { tools, requests } = load(name);
    const texts = requests.map(({ text }) => rewrite(text));
    for (const row of rows) {
      row.push(share(await methods[row[0]](tools, texts), requests));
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
export async function recorded(methods) {
  const { tools, requests } = load("livemcp_agent");
  const starts = requests.filter(({ first }) => first).length;
  console.log("\n### A recorded agent: searches that found a tool which the task needs, %\n");
  console.log(
    `| Search | First search of ${starts} tasks, first place | First 3 | ` +
      `All ${requests.length} searches, first place | First 3 |\n|---|---:|---:|---:|---:|`,
  );
  for (const [name, method] of Object.entries(methods)) {
    const found = await method(
      tools,
      requests.map(({ text }) => text),
    );
    const hit = (firstOnly, places) => {
      const some = requests.map((request, at) => [request, found[at]]);
      const hits = some
        .filter(([{ first }]) => first || !firstOnly)
        .map(([{ needed }, names]) => names.slice(0, places).some((name) => needed[0].has(name)));
      return hits.map(Number);
    };
    keep(name, "recorded", hit(true, 3));
    const cells = [hit(true, 1), hit(true, 3), hit(false, 1), hit(false, 3)];
    console.log(`| ${name} | ${cells.map((hits) => (100 * mean(hits)).toFixed(1)).join(" | ")} |`);
  }
}
