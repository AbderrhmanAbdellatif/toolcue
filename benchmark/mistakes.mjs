// How many of the calls that fail are a mistake that the agent has made before?
//
//     (cd js && npm ci && npm run build)
//     python3 benchmark/runs.py
//     node benchmark/mistakes.mjs [DATA_DIR]        (default: benchmark/data, 2 seconds)
//
// MCPMark and LiveMCPBench have published what seven models did with MCP servers. A tenth of the
// tasks is new, together with those that have the same pages or files, and `toolcue learn` reads the
// runs of all others. So it goes ten times. A new call that failed is known if it has a form that
// never worked in those runs. Calls that worked and have such a form show how often this is wrong.
// Options, after DATA_DIR:
//
//     --rules      which mistakes are known, if each model learns from its own runs
//     --sessions   how many earlier runs with a server it takes
//     --chance     how much would be learned if it were drawn by lot which calls of a tool failed

import { readFileSync } from "node:fs";
import { hasForm, mistakesIn } from "../js/dist/check/mistakes.js";
import { Reader } from "../js/dist/check/sessions.js";
import { here } from "./shared.mjs";

const options = process.argv.slice(2);
const data = options.find((option) => !option.startsWith("--")) ?? here("data");
const PARTS = 10;
const REPEATS = 20;

let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const shuffled = (all) =>
  all
    .map((one) => ({ one, at: random() }))
    .sort((a, b) => a.at - b.at)
    .map(({ one }) => one);

function made({ steps }) {
  const reader = new Reader();
  for (const { said, call, id, args, result, error, text } of steps) {
    if (said !== undefined) reader.read({ kind: "said", text: said });
    else if (call !== undefined) reader.read({ kind: "call", id, tools: [call], input: args });
    else reader.read({ kind: "result", id: result, error, text });
  }
  return reader.end().made;
}

const load = (name) =>
  JSON.parse(readFileSync(`${data}/runs/${name}.json`, "utf8")).map((run) => ({
    ...run,
    made: made(run),
  }));

function known(past) {
  const tools = new Set(past.flatMap((run) => [...run.keys()]));
  return new Map(
    [...tools].map((tool) => [tool, mistakesIn(past.map((run) => run.get(tool) ?? []))]),
  );
}

/** A fixed order that has nothing to do with the names. */
const mixed = (names) => {
  const order = (name) =>
    [...name].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 9973, 7);
  return [...names].sort((a, b) => order(a) - order(b) || (a < b ? -1 : 1));
};

function test(runs, pastOf) {
  const sums = { failed: 0, known: 0, worked: 0, wrong: 0, sessions: 0, helped: 0 };
  const forms = new Map();
  const groups = mixed(new Set(runs.map(({ group }) => group)));
  for (let part = 0; part < PARTS; part++) {
    const left = new Set(groups.filter((_, at) => at % PARTS === part));
    const mistakes = known(pastOf(left).map((run) => run.made));
    for (const run of runs.filter(({ group }) => left.has(group))) {
      let helped = false;
      for (const [tool, calls] of run.made) {
        for (const call of calls) {
          const form = (mistakes.get(tool) ?? []).find((mistake) => hasForm(call, mistake.form));
          if (!call.failed) {
            sums.worked++;
            if (form) sums.wrong++;
            continue;
          }
          sums.failed++;
          if (!form) continue;
          sums.known++;
          helped = true;
          const key = `${tool.slice(5)}, ${form.form}`;
          forms.set(key, (forms.get(key) ?? 0) + 1);
        }
      }
      sums.sessions++;
      if (helped) sums.helped++;
    }
  }
  return { ...sums, forms };
}

const percent = (part, all) => `${((100 * part) / all).toFixed(0)}%`;
const row = (name, { failed, known, worked, wrong, sessions, helped }) =>
  `| ${name} | ${failed} | ${known} (${percent(known, failed)}) | ${helped} of ${sessions} | ${wrong} of ${worked} |`;
const mark = load("mcpmark");
const live = load("livemcpbench");
const models = [...new Set(mark.map(({ model }) => model))].sort();
const lines = [
  "| Agent, and what it learns from | Failed calls | Known mistakes | In sessions | Calls that worked, but have the form of a mistake |",
  "| --- | ---: | ---: | ---: | ---: |",
];
const ownOf = (model) => mark.filter((run) => run.model === model);
const others = (runs, left) => runs.filter(({ group }) => !left.has(group));
const all = (results) => {
  const sum = (key) => results.reduce((total, own) => total + own[key], 0);
  const keys = ["failed", "known", "worked", "wrong", "sessions", "helped"];
  return Object.fromEntries(keys.map((key) => [key, sum(key)]));
};
const own = models.map((model) => test(ownOf(model), (left) => others(ownOf(model), left)));
const five = models.map((model) =>
  test(ownOf(model), (left) => others(mark, left).filter((run) => run.model !== model)),
);
const sonnet = test(live, (left) => others(live, left));
models.forEach((model, at) => lines.push(row(`${model}, its own runs`, own[at])));
lines.push(row("**All six, each from its own runs**", all(own)));
models.forEach((model, at) => lines.push(row(`${model}, the runs of the other five`, five[at])));
lines.push(row("**All six, each from the runs of the others**", all(five)));
lines.push(row("claude-sonnet-4, its own runs of LiveMCPBench", sonnet));
console.log(lines.join("\n"));
if (options.includes("--rules")) {
  for (const [name, results] of [
    ["MCPMark", own],
    ["LiveMCPBench", [sonnet]],
  ]) {
    const times = new Map();
    for (const [form, many] of results.flatMap(({ forms }) => [...forms])) {
      times.set(form, (times.get(form) ?? 0) + many);
    }
    const sorted = [...times].sort((a, b) => b[1] - a[1]);
    console.log(`\n${name}\n${sorted.map(([form, many]) => `${many} × ${form}`).join("\n")}`);
  }
}
if (options.includes("--sessions")) {
  const serverOf = ({ group }) => group.split("/")[0];
  const some = (runs, many) => {
    const seen = new Map();
    return shuffled(runs).filter((run) => {
      const before = seen.get(serverOf(run)) ?? 0;
      seen.set(serverOf(run), before + 1);
      return before < many;
    });
  };
  console.log(
    "\n| Earlier runs with the server | Known mistakes, of the failed calls |\n| ---: | ---: |",
  );
  for (const many of [2, 5, 10, 20]) {
    const results = models.flatMap((model) =>
      Array.from({ length: REPEATS }, () =>
        test(ownOf(model), (left) => some(others(ownOf(model), left), many)),
      ),
    );
    const { failed, known } = all(results);
    console.log(`| ${many} | ${percent(known, failed)} |`);
  }
  const { failed, known } = all(own);
  console.log(`| All | ${percent(known, failed)} |`);
}
if (options.includes("--chance")) {
  // The same calls, but which of the calls of a tool failed, and how, is mixed.
  const mix = (runs) => {
    const tools = new Set(runs.flatMap(({ made }) => [...made.keys()]));
    const ends = new Map(
      [...tools].map((tool) => {
        return [tool, shuffled(runs.flatMap(({ made }) => made.get(tool) ?? []))];
      }),
    );
    return runs.map(({ made }) => {
      const mixed = [...made].map(([tool, calls]) => {
        const other = calls.map(({ traits, objects }) => {
          const { failed, named, repair } = ends.get(tool).pop();
          return { traits, objects, failed, named, repair };
        });
        return [tool, other];
      });
      return new Map(mixed);
    });
  };
  const many = (past) => [...known(past).values()].flat().length;
  console.log(
    "\n| Agent | Mistakes learned from all of its runs | If it were chance which calls failed |\n| --- | ---: | ---: |",
  );
  for (const [model, runs] of [
    ...models.map((model) => [model, ownOf(model)]),
    ["claude-sonnet-4, LiveMCPBench", live],
  ]) {
    const mixes = Array.from({ length: REPEATS }, () => many(mix(runs)));
    const mean = mixes.reduce((sum, own) => sum + own, 0) / mixes.length;
    console.log(`| ${model} | ${many(runs.map(({ made }) => made))} | ${mean.toFixed(1)} |`);
  }
}
