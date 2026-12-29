// How often toolcue finds a tool described in English for a request in Hinglish, which is Hindi in
// Latin letters mixed with English, and how much it helps to learn such requests.
//
//     (cd js && npm ci && npm run build)
//     node benchmark/hinglish.mjs [DATA_DIR] [DIST_DIR]   (default: benchmark/data and js/dist)
//
// It needs Node 22 or newer, downloads 3 MB and takes half a minute.
//
// In Hinglish-TOP, native speakers wrote requests to a voice assistant a second time in Hinglish.
// Each of the 58 things that they ask for is a tool here, as in languages.mjs: its description is
// five of its requests in the training part, and its name says nothing. Which five it is moves the
// numbers by up to 5 points, so all are means of ten draws. The way to measure was chosen with the
// part `validation`, and this scores the part `test`.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { here, mean } from "./shared.mjs";

const SOURCE =
  "https://raw.githubusercontent.com/google-research-datasets/Hinglish-TOP-Dataset/" +
  "fdd3998a6573130659bfa1ce4b1ebe698df2bf3a/Dataset/Human%20Annotated%20Data";
const DRAWS = 10;
const LEARNED = [0, 1, 5, 20];
const [data = here("data"), dist = here("../js/dist")] = process.argv.slice(2);
const load = (file) => import(pathToFileURL(resolve(dist, file)));
const { Index } = await load("index.js");
const { content } = await load("lessons.js");

async function read(part) {
  const file = `${data}/hinglish/${part}.tsv`;
  if (!existsSync(file)) {
    const answer = await fetch(`${SOURCE}/${part}.tsv`);
    if (!answer.ok) throw new Error(`${answer.status} for ${answer.url}`);
    mkdirSync(`${data}/hinglish`, { recursive: true });
    writeFileSync(file, Buffer.from(await answer.arrayBuffer()));
  }
  const [, ...lines] = readFileSync(file, "utf8").trim().split(/\r?\n/);
  return lines.map((line) => {
    const [english, hinglish, parse] = line.split("\t");
    return { english, hinglish, intent: /^\[IN:(\w+)/.exec(parse)[1] };
  });
}

/** Hundreds of requests of the test part are in the training part too, and some come twice. */
const seen = new Set();
function isNew({ english, hinglish }) {
  const plain = (text) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const texts = [plain(english), plain(hinglish)];
  const known = texts.some((text) => seen.has(text));
  texts.forEach((text) => seen.add(text));
  return !known;
}
const things = Map.groupBy((await read("train")).filter(isNew), ({ intent }) => intent);
const intents = [...things.keys()].sort();
const asked = (await read("test")).filter(({ intent }) => things.has(intent)).filter(isNew);

// Without digits, because "10 am" finds a `tool_10`.
const letter = (at) => String.fromCharCode(97 + at);
const names = intents.map((_, at) => `qx${letter(Math.floor(at / 26))}${letter(at % 26)}`);
const wanted = asked.map(({ intent }) => names[intents.indexOf(intent)]);
const nameless = new Index();
nameless.add(names.map((name) => ({ name })));
for (const { english, hinglish } of asked) {
  const found = [english, hinglish].flatMap((text) => nameless.search(text));
  assert.equal(found.length, 0, `a name says something about "${hinglish}"`);
}

let seed = 1;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
/** For each tool its training requests in random order: five to describe it, others to learn. */
const draws = Array.from({ length: DRAWS }, () =>
  intents.map((intent) => {
    const left = [...things.get(intent)];
    return things.get(intent).map(() => left.splice(Math.floor(random() * left.length), 1)[0]);
  }),
);

const runs = new Map();
/** In each draw, the first five tools for each request. */
function run(said, asks, many) {
  const key = `${said} ${asks} ${many}`;
  if (!runs.has(key)) {
    const found = draws.map((draw) => {
      const index = new Index();
      const describe = (own) => own.slice(0, 5).map((one) => one[said]);
      index.add(
        draw.map((own, at) => ({ name: names[at], description: describe(own).join(". ") })),
      );
      draw.forEach((own, at) => {
        for (const one of own.slice(5, 5 + many)) index.learn(one[asks], names[at]);
      });
      return asked.map((one) => index.search(one[asks], 5).map(({ name }) => name));
    });
    runs.set(key, found);
  }
  return runs.get(key);
}
const isThere = (found, at) => found.includes(wanted[at]);
const isFirst = (found, at) => found[0] === wanted[at];
const isEmpty = (found) => found.length === 0;
const all = [...asked.keys()];
/** In each draw, for how many of these requests in 100. */
const shares = (found, is, some = all) =>
  found.map((one) => 100 * mean(some.map((at) => Number(is(one[at], at)))));

const row = (...cells) => console.log(`| ${cells.join(" | ")} |`);
function heads(...cells) {
  console.log();
  row(...cells);
  console.log(`|---|${"---:|".repeat(cells.length - 1)}`);
}
const shown = (values) => mean(values).toFixed(1);
const ranged = (values) =>
  `${shown(values)} (${Math.min(...values).toFixed(1)} to ${Math.max(...values).toFixed(1)})`;

const spare = intents.map((intent) => Math.max(0, things.get(intent).length - 5));
console.log(
  `${asked.length} requests for ${intents.length} tools. ` +
    `${spare.filter((count) => count === 0).length} of the tools have nothing to learn. ` +
    `Means of ${DRAWS} draws, and the lowest and the highest.`,
);
heads(
  "Description, request",
  "Learned for each tool, up to",
  "Right tool in the first 5, %",
  "Right tool first, %",
  "Nothing found, %",
);
for (const [said, asks, many] of [
  ["english", "english", 0],
  ["hinglish", "hinglish", 0],
  ...LEARNED.map((many) => ["english", "hinglish", many]),
]) {
  const found = run(said, asks, many);
  const cells = [isThere, isFirst].map((is) => ranged(shares(found, is)));
  row(`${said}, ${asks}`, many, ...cells, shown(shares(found, isEmpty)));
}

/** The right tool in the first 5, for requests with so many of something. */
function split(title, counts, bounds, languages) {
  const columns = languages.flatMap((asks) => LEARNED.map((many) => [asks, many]));
  heads(title, "Requests", ...columns.map(([asks, many]) => `${asks}, ${many} learned`));
  bounds.forEach((least, at) => {
    const most = (bounds[at + 1] ?? Infinity) - 1;
    const some = all.filter((one) => counts[one] >= least && counts[one] <= most);
    const cells = columns.map(([asks, many]) =>
      shown(shares(run("english", asks, many), isThere, some)),
    );
    const more = most === Infinity ? " or more" : ` to ${most}`;
    row(most === least ? least : least + more, some.length, ...cells);
  });
}
/** The words that a request shares with its English original, without numbers. */
const kept = asked.map(({ english, hinglish }) => {
  const own = content(english);
  return content(hinglish).filter((word) => own.includes(word)).length;
});
split("English words in the request", kept, [0, 1, 2, 3, 4], ["hinglish"]);
const learnable = wanted.map((name) => spare[names.indexOf(name)]);
split("Requests to learn for its tool", learnable, [0, 1, 5, 20], ["hinglish", "english"]);
