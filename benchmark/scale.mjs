// The npm package with large catalogs, as `cargo run --release -- data scale` for the crate.
//
//     (cd js && npm ci && npm run build)
//     node benchmark/scale.mjs [DATA_DIR] [SIZES] [DIST_DIR]
//
// By default benchmark/data, 1000,10000,100000 tools and js/dist. Takes a minute and 3 GB.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { here } from "./shared.mjs";

const [data = here("data"), sizes = "1000,10000,100000", dist = here("../js/dist")] =
  process.argv.slice(2);
const { Index } = await import(pathToFileURL(resolve(dist, "index.js")));
const read = (name) => JSON.parse(readFileSync(`${data}/${name}.json`, "utf8"));
const { tools: own, queries } = read("toolret_toolbench");
const written = read("ots_mcp_1k_searches").queries.map(({ q }) => q);
const lines = written
  .flatMap((q) => q.split("\n"))
  .filter(Boolean)
  .slice(0, 200);
const questions = queries.slice(0, 200).map(({ q }) => q);
const SERVER = 100;

/** The same tools as in benchmark/src/scale.rs. */
function tool(at) {
  const round = Math.floor(at / own.length);
  const pick = (step) => own[(at + round * step) % own.length];
  return {
    name: pick(0).name,
    description: pick(104_729).description,
    inputSchema: pick(7919).schema,
  };
}

function timed(work) {
  const start = performance.now();
  work();
  return performance.now() - start;
}

/** The times that 50%, 95% and 99% stay below, in microseconds. */
function spread(times) {
  times.sort((a, b) => a - b);
  const at = (share) => 1000 * times[Math.floor((times.length - 1) * share)];
  return [0.5, 0.95, 0.99].map((share) => at(share).toFixed(0)).join(" / ");
}

console.log(
  "| Tools | Build, seconds | Search, a line of a model | Search, full question | First search after a change | Replace one tool | Server with 100 tools comes again |",
);
console.log("|---:|---:|---:|---:|---:|---:|---:|");
for (const size of sizes.split(",").map(Number)) {
  const index = new Index();
  const server = (number) => Array.from({ length: SERVER }, (_, at) => tool(number * SERVER + at));
  const built = timed(() => {
    for (let number = 0; number * SERVER < size; number++) {
      index.add(server(number), `vendor${number}`);
    }
  });
  const each = (texts) => {
    texts.forEach((text) => index.search(text));
    return [1, 2, 3].flatMap(() => texts.map((text) => timed(() => index.search(text))));
  };
  const [short, long] = [each(lines), each(questions)];
  const [cold, replaced] = [[], []];
  for (let at = 0; at < 100; at++) {
    replaced.push(timed(() => index.add(tool(at), `vendor${Math.floor(at / SERVER)}`)));
    cold.push(timed(() => index.search(written[at])));
  }
  const last = size / SERVER - 1;
  const again = timed(() => {
    index.removeServer(`vendor${last}`);
    index.add(server(last), `vendor${last}`);
  });
  const cells = [spread(short), spread(long), spread(cold), spread(replaced)];
  console.log(
    `| ${size} | ${(built / 1000).toFixed(1)} | ${cells.join(" | ")} | ${(1000 * again).toFixed(0)} |`,
  );
}
