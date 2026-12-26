// What do examples of searches change when all tools of a server get them?
//
//     (cd js && npm ci && npm run build)
//     node benchmark/whole.mjs [FOLDER]        (default: examples/check, whose servers `npx` starts)
//
// Every tool gets the examples that `toolcue check` proposes. Only the other searches count, first
// with the definitions as they are and then with the examples.

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { check, strangers } from "../js/dist/check/check.js";
import { list } from "../js/dist/check/client.js";
import { definitions, publicTools, readSetup } from "../js/dist/check/files.js";
import { examples } from "../js/dist/check/report.js";
import { here, mean } from "./shared.mjs";

const PATIENCE = 120_000;
const folder = process.argv[2] ?? here("../examples/check");
const percent = (value) => (100 * value).toFixed(1);

console.log(
  "| Server | Tools | All searches | The others, before | After | Tools with more, less |",
);
console.log("|---|---:|---:|---:|---:|---:|");
const rows = [];
for (const file of readdirSync(folder).filter((name) => name.endsWith(".json"))) {
  const { servers, searches } = readSetup(join(folder, file));
  const [[name, server]] = Object.entries(servers);
  const tools = definitions(name, await list(server, PATIENCE));
  const others = strangers(tools, publicTools());
  const now = check(tools, searches, others);
  const better = tools.map((tool, at) => {
    const texts = examples(now.tools[at]).join("; ");
    return { ...tool, description: `${tool.description}\nFor example: ${texts}.` };
  });
  const then = check(better, searches, others);
  const gains = then.tools.map(({ found, withoutExamples }) => found - withoutExamples);
  const some = (test) => gains.filter(test).length;
  rows.push([now.found, then.withoutExamples, then.found]);
  const cells = [name, tools.length, ...rows.at(-1).map(percent)];
  console.log(`| ${cells.join(" | ")} | ${some((g) => g > 1e-9)}, ${some((g) => g < -1e-9)} |`);
}
const means = [0, 1, 2].map((at) => percent(mean(rows.map((row) => row[at]))));
console.log(`| Mean | | ${means.join(" | ")} | |`);
