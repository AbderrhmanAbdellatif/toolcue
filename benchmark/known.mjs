// Do agents find more of the tools they need when the servers have the searches that toolcue knows?
//
//     (cd js && npm ci && npm run build)
//     python3 benchmark/prepare.py
//     node benchmark/known.mjs [DATA_DIR]           (default: benchmark/data, about a minute)
//     node benchmark/known.mjs DATA_DIR --one       (one server at a time, about half an hour)
//     python3 benchmark/known.py [DATA_DIR]         (the same for three embedding models)
//
// The tools are the 525 of LiveMCPBench, and Claude Opus 5.6 wrote the searches for them from the
// definitions. Who searches here had no part in it: an agent with Claude Sonnet 4, in a run that
// LiveMCPBench has published, and Claude Sonnet 5.6 and Claude Haiku 5.5, which wrote searches for
// the 94 tasks and saw no tool.

import { readFileSync } from "node:fs";
import { withExamples } from "../js/dist/check/better.js";
import { known } from "../js/dist/check/known.js";
import { SEARCHES } from "../js/dist/check/searches.js";
import { Index } from "../js/dist/index.js";
import { here, interval, mean } from "./shared.mjs";

const [folder = here("data"), option] = process.argv.slice(2);
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const { tools: all, queries } = read(`${folder}/livemcp_agent.json`);
/** The agent's searches, but for one that is in BENCHMARK.md, which Claude Opus 5.6 had read. */
const recorded = queries.filter(({ q }) => !q.includes("meeting point"));
const { queries: tasks } = read(`${folder}/livemcpbench.json`);

const servers = [...new Set(all.map(({ server }) => server))];
const searches = new Map(
  servers.map((server) => {
    const names = all.filter((tool) => tool.server === server).map(({ name }) => name);
    return [server, known(server, names).searches];
  }),
);
const tools = all.map(({ server, name, description = "", schema = {} }) => {
  return { server, name, title: "", description, schema, instructions: "" };
});
const better = tools.map((tool) => {
  const texts = searches.get(tool.server)[tool.name];
  return { ...tool, description: withExamples(tool.description, texts) };
});

/** Each has the searches of one step, and the tools that do it. A task has several steps. */
const steps = {
  "The agent": recorded.map(({ q, gold }) => [{ texts: [q], right: gold.flat() }]),
  ...Object.fromEntries(
    ["sonnet-5-6", "haiku-5-5"].map((model) => {
      const own = read(here(`searches-claude-${model}.json`));
      const texts = own.searches.livemcpbench;
      return [
        own.model,
        tasks.map(({ gold }, at) => gold.map((right) => ({ texts: texts[at], right }))),
      ];
    }),
  ),
};

/** toolcue itself, as in the MCP gateway, whose index has the searches and the model does not. */
const own = {
  name: "toolcue",
  shows: 5,
  over: (tools) => {
    const index = new Index();
    const places = new Map(tools.map(({ server, name }, at) => [`${server}/${name}`, at]));
    for (const { server, name, description, schema } of tools) {
      index.add([{ name, description, inputSchema: schema }], server);
    }
    return (text) =>
      index.search(text, 5).map(({ server, name }) => places.get(`${server}/${name}`));
  },
};

/** For every step, whether the search shows one of the right tools. */
function shown({ over, shows }, tools) {
  const find = over(tools);
  const known = new Map();
  const first = (text) => {
    if (!known.has(text)) known.set(text, find(text).slice(0, shows));
    return known.get(text);
  };
  const isShown = ({ texts, right }) =>
    Number(texts.some((text) => first(text).some((place) => right.includes(place))));
  return Object.values(steps).map((all) => all.map((some) => some.map(isShown)));
}

const percent = (value) => (100 * value).toFixed(1);
const row = (cells) => console.log(`| ${cells.join(" | ")} |`);

if (option === "--one") {
  const sum = Object.fromEntries(["own", "other"].map((whose) => [whose, [0, 0, 0]]));
  const base = SEARCHES.map((search) => shown(search, tools));
  for (const server of servers) {
    const changed = tools.map((tool, at) => (tool.server === server ? better[at] : tool));
    SEARCHES.forEach((search, which) => {
      const now = shown(search, changed);
      Object.values(steps).forEach((all, who) =>
        all.forEach((some, at) =>
          some.forEach(({ right }, step) => {
            const isOwn = right.some((place) => tools[place].server === server);
            const counts = sum[isOwn ? "own" : "other"];
            counts[0] += base[which][who][at][step];
            counts[1] += now[who][at][step];
            counts[2]++;
          }),
        ),
      );
    });
  }
  row(["Tools", "As they are", "One server with examples"]);
  row(["---", "---:", "---:"]);
  row(["Of this server", ...sum.own.slice(0, 2).map((count) => percent(count / sum.own[2]))]);
  row(["Of the 68 others", ...sum.other.slice(0, 2).map((count) => percent(count / sum.other[2]))]);
} else {
  row(["Search", ...Object.keys(steps).flatMap((who) => [who, "with examples"])]);
  row(["---", ...Object.keys(steps).flatMap(() => ["---:", "---:"])]);
  const rates = [...SEARCHES, own].map((search) => {
    const both = [tools, better].map((some) => shown(search, some).map((all) => all.map(mean)));
    row([search.name, ...both[0].flatMap((_, who) => both.map((all) => percent(mean(all[who]))))]);
    return both;
  });
  const others = rates.slice(0, SEARCHES.length);
  Object.keys(steps).forEach((who, at) => {
    const [before, after] = [0, 1].map((when) =>
      steps[who].map((_, task) => mean(others.map((both) => both[when][at][task]))),
    );
    const gains = after.map((value, task) => value - before[task]);
    const count = (test) => gains.filter(test).length;
    console.log(
      `\n${who}, mean of the 18: ${percent(mean(before))} → ${percent(mean(after))}, ` +
        `gain ${percent(mean(gains))} (${interval(gains).map(percent).join(" to ")}), ` +
        `better in ${count((gain) => gain > 1e-9)} of ${gains.length}, ` +
        `worse in ${count((gain) => gain < -1e-9)}`,
    );
  });
}
