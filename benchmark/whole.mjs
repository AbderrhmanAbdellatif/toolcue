// What do examples of searches change for the tools of popular servers?
//
//     (cd js && npm ci && npm run build)
//     node benchmark/whole.mjs [FOLDER]     (default: python/toolcue/searches, needs npx and uvx)
//
// This is the result of `toolcue check` for every server that a file of the folder can start: how
// often a search shows its tool, and how often if the descriptions had the others as examples.

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { check, strangers } from "../js/dist/check/check.js";
import { list } from "../js/dist/check/client.js";
import { definitions, publicTools } from "../js/dist/check/files.js";
import { more } from "../js/dist/check/known.js";
import { here, mean, started } from "./shared.mjs";

const PATIENCE = 120_000;
const folder = process.argv[2] ?? here("../python/toolcue/searches");
const percent = (value) => (100 * value).toFixed(1);
const row = (cells) => console.log(`| ${cells.join(" | ")} |`);

row([
  "Server",
  "Tools",
  "Shown",
  "With examples",
  "By Codex",
  "With examples",
  "Searches with less",
]);
row(["---", "---:", "---:", "---:", "---:", "---:", "---"]);
const rates = [];
for (const file of readdirSync(folder).filter((name) => name.endsWith(".json"))) {
  const server = started(join(folder, file));
  if (server === undefined) continue;
  const tools = definitions(server.name, await list(server, PATIENCE));
  const [{ searches }] = more(tools, {});
  const { found, withExamples, agents } = check(tools, searches, strangers(tools, publicTools()));
  const codex = agents.find(({ name }) => name === "Codex");
  rates.push([found, withExamples, codex.found, codex.withExamples]);
  const less = agents.filter((agent) => agent.withExamples < agent.found).map(({ name }) => name);
  row([server.name, tools.length, ...rates.at(-1).map(percent), less.join(", ")]);
}
row(["Mean", "", ...[0, 1, 2, 3].map((at) => percent(mean(rates.map((all) => all[at])))), ""]);
