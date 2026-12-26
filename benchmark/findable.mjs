// Do agents find a tool more often when its description ends with examples of searches?
//
//     (cd js && npm ci && npm run build)
//     python3 benchmark/prepare.py
//     node benchmark/findable.mjs [DATA_DIR]        (default: benchmark/data, about 5 minutes)
//     python3 benchmark/findable.py [DATA_DIR]      (the same for three embedding models)
//
// `examples.json` has six searches for each of 76 tools, which a model wrote from the definitions.
// What counts is whether the searches of two other models find the tool, which they wrote for the
// tasks of OTS-MCP-1k without seeing any tool.

import { readFileSync, writeFileSync } from "node:fs";
import { SEARCHES } from "../js/dist/check/searches.js";
import { Index } from "../js/dist/index.js";
import { here, mean } from "./shared.mjs";

const folder = process.argv[2] ?? here("data");
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const data = read(`${folder}/ots_mcp_1k.json`);
const requests = data.queries;
const tools = data.tools.map((tool) => ({
  server: tool.server ?? "",
  name: tool.name,
  title: "",
  description: tool.description ?? "",
  schema: tool.schema ?? {},
  instructions: "",
}));
/** What each model searched for in each task. The first one also wrote `examples.json`. */
const [first, ...others] = [
  "searches.json",
  "searches-claude-sonnet-5-6.json",
  "searches-claude-haiku-5-5.json",
].map((file) => {
  const { ots_mcp_1k } = read(here(file)).searches;
  return requests.map((_, task) => ots_mcp_1k[task]);
});

const index = (tools) => SEARCHES.map(({ over, shows }) => [over(tools), shows]);
const shown = (searches, text) => searches.map(([find, shows]) => find(text).slice(0, shows));
/** The share of the 18 searches that show one of the tools for one of the texts. */
const share = (searches, texts, wanted) => {
  const found = texts.map((text) => shown(searches, text));
  return mean(
    searches.map((_, at) => Number(found.some((one) => one[at].some((p) => wanted.includes(p))))),
  );
};
const withExamples = (place, texts) =>
  texts.length === 0
    ? tools[place]
    : {
        ...tools[place],
        description: `${tools[place].description}\nFor example: ${texts.join("; ")}.`,
      };
const changed = (place, texts) => tools.with(place, withExamples(place, texts));

/** 95% of the means of random draws are between these two. */
function interval(values) {
  let seed = 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const draw = () => mean(values.map(() => values[Math.floor(random() * values.length)]));
  const means = Array.from({ length: 4000 }, draw).sort((a, b) => a - b);
  return [means[100], means[3899]];
}
const percent = (value) => (100 * value).toFixed(1);

const base = index(tools);
const own = new Map(
  read(here("examples.json")).searches.flatMap(({ tools, searches }) =>
    tools.map((place) => [place, searches]),
  ),
);
/** The tasks with one needed tool, so that all searches in it are for this tool. */
const single = requests.flatMap(({ gold }, task) => (gold.length === 1 ? [task] : []));
const tasksOf = (place) => single.filter((task) => requests[task].gold[0].includes(place));
const real = (searches, place) =>
  mean(tasksOf(place).flatMap((task) => others.map((by) => share(searches, by[task], [place]))));
const each = (searches, texts, place) =>
  mean(texts.map((text) => share(searches, [text], [place])));

const places = [...own.keys()];
const before = places.map((place) => real(base, place));
const sorted = new Map(
  [...own].map(([place, texts]) => {
    const scored = texts.map((text) => [share(base, [text], [place]), text]);
    return [place, scored.sort(([a], [b]) => a - b).map(([, text]) => text)];
  }),
);

/** Halves of the six searches: one goes into the description, and the check would count the other. */
const HALVES = [
  [0, 1, 2],
  [3, 4, 5],
  [0, 2, 4],
  [1, 3, 5],
];

/** All needs of all tasks, when many tools are changed at once. */
function everyone(tools, mine) {
  const searches = index(tools);
  const needs = requests.flatMap(({ gold }, task) =>
    gold
      .filter((group) => group.some((place) => own.has(place)) === mine)
      .flatMap((group) => others.map((by) => share(searches, by[task], group))),
  );
  return mean(needs);
}

const used = single.filter((task) => requests[task].gold[0].some((place) => own.has(place)));
console.log(
  `${places.length} tools, ${used.length} tasks, 2 models, ${SEARCHES.length} searches\n`,
);
const written = places.map((place) => each(base, own.get(place), place));
const one = places.map((place) => {
  const texts = tasksOf(place).flatMap((task) => others.flatMap((by) => by[task]));
  return each(base, texts, place);
});
console.log(`A search in examples.json shows the tool: ${percent(mean(written))}%`);
console.log(`A search for a task shows it: ${percent(mean(one))}%`);
console.log(`Rank correlation of the two over the tools: ${correlation(written, one).toFixed(2)}`);
const halves = places.flatMap((place) =>
  HALVES.map((half) => {
    const texts = own.get(place);
    const searches = index(
      changed(
        place,
        half.map((at) => texts[at]),
      ),
    );
    const rest = texts.filter((_, at) => !half.includes(at));
    const tasks = tasksOf(place).flatMap((task) => others.flatMap((by) => by[task]));
    return [rest, tasks].flatMap((some) => [each(base, some, place), each(searches, some, place)]);
  }),
);
const [restBefore, restAfter, taskBefore, taskAfter] = [0, 1, 2, 3].map((at) =>
  percent(mean(halves.map((all) => all[at]))),
);
console.log(
  `With half of them in the description, another one: ${restBefore}% → ${restAfter}%, ` +
    `and a search for a task: ${taskBefore}% → ${taskAfter}%\n`,
);

console.log(
  "| Examples in the description | Shown for the task, % | Gain, 95% interval | Better, worse | All tools changed | Other tools |",
);
console.log("|---|---:|---:|---:|---:|---:|");
const out = { before: {}, after: {} };
for (const count of [0, 1, 2, 3, 6]) {
  // As the command proposes them: every second one, from the least found on.
  const given = (place) =>
    count === 6 ? sorted.get(place) : [0, 2, 4].slice(0, count).map((at) => sorted.get(place)[at]);
  const after = places.map((place) =>
    count === 0 ? real(base, place) : real(index(changed(place, given(place))), place),
  );
  const gains = after.map((value, at) => value - before[at]);
  const all = tools.map((tool, place) =>
    own.has(place) ? withExamples(place, given(place)) : tool,
  );
  const cells = [
    count === 0 ? "None" : String(count),
    percent(mean(after)),
    count === 0 ? "" : `${percent(mean(gains))} (${interval(gains).map(percent).join(" to ")})`,
    count === 0
      ? ""
      : [gains.filter((g) => g > 1e-9).length, gains.filter((g) => g < -1e-9).length].join(", "),
    percent(everyone(all, true)),
    percent(everyone(all, false)),
  ];
  console.log(`| ${cells.join(" | ")} |`);
  if (count === 3) {
    for (const place of places) out.after[place] = withExamples(place, given(place)).description;
  }
}
for (const place of places) {
  out.before[place] = tasksOf(place).flatMap((task) => others.map((by) => by[task]));
}
writeFileSync(here("findable.json"), JSON.stringify({ tasks: out.before, changed: out.after }));

/** The searches of one task in the description, tried with those of other models for other tasks. */
const groups = new Map();
for (const place of new Set(single.flatMap((task) => requests[task].gold[0]))) {
  const tasks = tasksOf(place);
  if (tasks.length < 2) continue;
  const key = requests[tasks[0]].gold[0][0];
  for (const task of tasks) {
    const rest = tasks.filter((other) => other !== task);
    const rate = (searches) =>
      mean(rest.flatMap((other) => others.map((by) => share(searches, by[other], [place]))));
    const pair = [rate(base), rate(index(changed(place, first[task])))];
    groups.set(key, [...(groups.get(key) ?? []), pair]);
  }
}
const pairs = [...groups.values()].map((all) => [0, 1].map((at) => mean(all.map((p) => p[at]))));
console.log(
  `\nExamples from one task, tried with other models on other tasks, for ${pairs.length} kinds of tools: ` +
    `${pairs[0].map((_, at) => percent(mean(pairs.map((p) => p[at])))).join(" → ")}, ` +
    `better for ${pairs.filter(([a, b]) => b > a + 1e-9).length}, worse for ${pairs.filter(([a, b]) => b < a - 1e-9).length}`,
);

/** The MCP gateway of `toolcue`, which puts the searches of its file into its index only. */
const wide = data.tools.map(({ name, description, schema }) => ({
  name,
  description,
  inputSchema: schema,
}));
console.log(
  "\nThe search of toolcue, with 5 results and searches for all 76 tools in its index:\n",
);
console.log("| Searches for each tool | Shown for the task, % | The tasks of the other tools, % |");
console.log("|---|---:|---:|");
for (const count of [0, 3, 6]) {
  const index = new Index();
  wide.forEach((tool, place) => {
    const texts = sorted.get(place) ?? [];
    const more = count === 6 ? texts : [0, 2, 4].slice(0, count).flatMap((at) => texts[at] ?? []);
    // Several servers have a tool of this name, so each gets a server of its own.
    index.add({ ...tool, description: [tool.description, ...more].join("\n") }, `${place}`);
  });
  const shows = (task) =>
    others.map((by) => {
      const found = index.searchAll(by[task], 5).map(({ server }) => Number(server));
      return Number(requests[task].gold[0].some((place) => found.includes(place)));
    });
  const rest = single.filter((task) => !used.includes(task));
  const rates = [
    mean(places.map((place) => mean(tasksOf(place).flatMap(shows)))),
    mean(rest.flatMap(shows)),
  ];
  console.log(`| ${[count === 0 ? "None" : count, ...rates.map(percent)].join(" | ")} |`);
}

function correlation(a, b) {
  const ranks = (values) => {
    const sorted = [...values].sort((x, y) => x - y);
    return values.map((value) => (sorted.indexOf(value) + sorted.lastIndexOf(value)) / 2);
  };
  const [x, y] = [ranks(a), ranks(b)];
  const [mx, my] = [mean(x), mean(y)];
  const product = mean(x.map((value, at) => (value - mx) * (y[at] - my)));
  const spread = (values, middle) => Math.sqrt(mean(values.map((value) => (value - middle) ** 2)));
  return product / (spread(x, mx) * spread(y, my));
}
