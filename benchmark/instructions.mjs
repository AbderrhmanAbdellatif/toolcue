// What do the instructions of a server change for the searches that read them?
//
//     (cd js && npm ci && npm run build)
//     node benchmark/instructions.mjs [FOLDER]     (default: python/toolcue/searches, needs npx and uvx)
//
// Codex and Pi look for words in the instructions too. How often do they show the right tool without
// them, with the first words of them, with all, and with as many words that nobody searches for?

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { check, strangers } from "../js/dist/check/check.js";
import { list } from "../js/dist/check/client.js";
import { definitions, publicTools } from "../js/dist/check/files.js";
import { more } from "../js/dist/check/known.js";
import { SEARCHES } from "../js/dist/check/searches.js";
import { here, started } from "./shared.mjs";

const PATIENCE = 120_000;
const folder = process.argv[2] ?? here("../python/toolcue/searches");
const percent = (value) => `${(100 * value).toFixed(0)}%`;
const strange = (words) => words.map((_, at) => `zq${at.toString(36)}x`);

console.log("| Server | Tools | Words | Search | None | First 25 | First 50 | All | Other words |");
console.log("|---|---:|---:|---|---:|---:|---:|---:|---:|");
for (const file of readdirSync(folder).filter((name) => name.endsWith(".json"))) {
  const server = started(join(folder, file));
  if (server === undefined) continue;
  const { name } = server;
  const listing = await list(server, PATIENCE);
  const words = listing.instructions.match(/\S+/g) ?? [];
  if (words.length === 0) continue;
  const own = definitions(name, listing);
  const [{ searches }] = more(own, {});
  const others = strangers(own, publicTools());
  for (const agent of SEARCHES.filter(({ readsInstructions }) => readsInstructions)) {
    const share = (some) => {
      const tools = definitions(name, { ...listing, instructions: some.join(" ") });
      return percent(check(tools, searches, others, [agent]).found);
    };
    const parts = [[], words.slice(0, 25), words.slice(0, 50), words, strange(words)].map(share);
    const cells = [name, listing.tools.length, words.length, agent.name, ...parts];
    console.log(`| ${cells.join(" | ")} |`);
  }
}
