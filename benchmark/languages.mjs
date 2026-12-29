// How often toolcue finds the right tool in 52 languages, with the same requests in all of them.
//
//     (cd js && npm ci && npm run build)
//     node benchmark/languages.mjs [DATA_DIR] [DIST_DIR]   (default: benchmark/data and js/dist)
//
// It needs Node 22 or newer, downloads 40 MB and takes a minute. DIST_DIR is for another version:
// `npm install --no-save toolcue@0.12.0`, and then node_modules/toolcue/dist.
//
// MASSIVE has requests to a voice assistant, each said in 52 languages, and which of 60 things a
// request is for. Each of the 60 is a tool here. Its description is the first five of its requests
// in the training part, and its name says nothing. How text is split was chosen with the part
// `dev`, and this scores the part `test`. In Greek and Vietnamese many people type without marks,
// so there the requests come a second time without them.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { here } from "./shared.mjs";

const SOURCE =
  "https://amazon-massive-nlu-dataset.s3.amazonaws.com/amazon-massive-dataset-1.1.tar.gz";
const [data = here("data"), dist = here("../js/dist")] = process.argv.slice(2);
const { Index } = await import(pathToFileURL(resolve(dist, "index.js")));

const folder = `${data}/massive`;
if (!existsSync(folder)) {
  const answer = await fetch(SOURCE);
  if (!answer.ok) throw new Error(`${answer.status} for ${SOURCE}`);
  const archive = Buffer.from(await answer.arrayBuffer());
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/massive.tar.gz`, archive);
  execFileSync("tar", ["xzf", "massive.tar.gz"], { cwd: folder });
}

const titles = new Intl.DisplayNames("en", { type: "language" });
const withoutMarks = (text) => text.normalize("NFD").replace(/\p{M}+/gu, "").replace(/đ/gi, "d");
console.log("| Language | Right tool in the first 5, % | Right tool first, % |\n|---|---:|---:|");
for (const file of readdirSync(`${folder}/1.1/data`).sort()) {
  const lines = readFileSync(`${folder}/1.1/data/${file}`, "utf8").trim().split("\n");
  const said = Map.groupBy(lines.map((line) => JSON.parse(line)), ({ partition }) => partition);
  const things = Map.groupBy(said.get("train"), ({ intent }) => intent);
  const intents = [...things.keys()].sort();
  const index = new Index();
  index.add(
    intents.map((intent, at) => {
      const five = things.get(intent).slice(0, 5);
      return { name: `tool_${at}`, description: five.map(({ utt }) => utt).join(". ") };
    }),
  );
  const asked = said.get("test").filter(({ intent }) => things.has(intent));
  const print = (title, typed) => {
    const places = asked.map(({ intent, utt }) => {
      const wanted = `tool_${intents.indexOf(intent)}`;
      return index.search(typed(utt), 5).findIndex(({ name }) => name === wanted);
    });
    const share = (counts) => ((100 * places.filter(counts).length) / places.length).toFixed(1);
    const [five, first] = [share((place) => place >= 0), share((place) => place === 0)];
    console.log(`| ${title} | ${five} | ${first} |`);
  };
  const locale = file.replace(".jsonl", "");
  const title = titles.of(locale.startsWith("zh") ? locale : locale.slice(0, 2));
  print(title, (text) => text);
  if (/^(el|vi)/.test(locale)) print(`${title}, typed without marks`, withoutMarks);
}
