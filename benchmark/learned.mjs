// Do agents find more of the tools they need after `toolcue learn` has read their past sessions?
//
//     (cd js && npm ci && npm run build)
//     python3 benchmark/prepare.py
//     node benchmark/learned.mjs [DATA_DIR]         (default: benchmark/data, about 3 minutes)
//     node benchmark/learned.mjs DATA_DIR --parts   (what each part brings, about 8 minutes)
//
// LiveMCPBench has published what an agent with Claude Sonnet 4 did in 93 of its 94 tasks: what it
// said, what it searched for and which of the 525 tools it called. A tenth of the tasks is new, and
// the sessions of all others are the past. The descriptions get what these teach, and then come the
// searches for the new tasks: those of the agent, and those that Claude Sonnet 5.6 and Claude Haiku
// 5.5 wrote for the tasks without seeing any tool. So it goes ten times.

import { readFileSync } from "node:fs";
import { withExamples } from "../js/dist/check/better.js";
import { known } from "../js/dist/check/known.js";
import { add, taughtFor } from "../js/dist/check/learned.js";
import { SEARCHES } from "../js/dist/check/searches.js";
import { Reader } from "../js/dist/check/sessions.js";
import { here, mean } from "./shared.mjs";

const PARTS = 10;
const [folder = here("data"), option] = process.argv.slice(2);
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const { tools: all, sessions } = read(`${folder}/livemcp_agent.json`);
const { queries: tasks } = read(`${folder}/livemcpbench.json`);

const tools = all.map(({ server, name, description = "", schema = {} }) => {
  return { server, name, title: "", description, schema, instructions: "" };
});
const servers = [...new Set(tools.map(({ server }) => server))];
const nameOf = (place) => `mcp__${tools[place].server}__${tools[place].name}`;
const nothing = tools.map(() => []);
/** The searches that come with toolcue. */
const given = tools.map(({ server, name }) => {
  const names = tools.filter((tool) => tool.server === server).map((tool) => tool.name);
  return known(server, names).searches[name];
});

/** For each task, texts to search for and the tools that they are for. */
const asked = {
  // As in known.mjs, without the search that Claude Opus 5.6 had read.
  "The agent": tasks.map(({ gold }, task) =>
    sessions
      .filter((session) => session.task === task)
      .flatMap(({ steps }) => steps.flatMap(({ search }) => (search ? [search] : [])))
      .filter((text) => !text.includes("meeting point"))
      .map((text) => ({ texts: [text], right: gold.flat() })),
  ),
  ...Object.fromEntries(
    ["sonnet-5-6", "haiku-5-5"].map((name) => {
      const { model, searches } = read(here(`searches-claude-${name}.json`));
      return [
        model,
        tasks.map(({ gold }, task) =>
          gold.map((right) => ({ texts: searches.livemcpbench[task], right })),
        ),
      ];
    }),
  ),
};

/** What a session taught, if its searches showed what `find` finds. */
function session({ steps }, find, from) {
  const reader = new Reader();
  steps.forEach((step, id) => {
    if (step.said !== undefined && from !== "searches") {
      reader.read({ kind: "said", text: step.said });
      return;
    }
    if (step.call !== undefined) reader.read({ kind: "call", id, tools: [nameOf(step.call)] });
    if (step.search !== undefined && from !== "said") {
      reader.read({ kind: "search", id, text: step.search });
      reader.read({ kind: "found", id, tools: (find?.(step.search) ?? step.shown).map(nameOf) });
    }
    reader.read({ kind: "answer" });
  });
  return reader.end();
}

/** The tools with the words of these sessions, and with other examples after them. */
function better(past, others) {
  const learned = { servers: add({ servers: {} }, past) };
  const taught = new Map(
    servers.map((server) => {
      return [
        server,
        taughtFor(
          learned,
          server,
          tools.filter((tool) => tool.server === server),
        ),
      ];
    }),
  );
  return tools.map((tool, place) => {
    const words = Object.hasOwn(taught.get(tool.server), tool.name)
      ? taught.get(tool.server)[tool.name]
      : [];
    return { ...tool, description: withExamples(tool.description, [...words, ...others[place]]) };
  });
}

const shows = ({ over, shows }, tools) => {
  const find = over(tools);
  return (text) => find(text).slice(0, shows);
};

/** For each task and each of its searches or steps, the share of the 18 that show a right tool. */
function rates({
  learns = true,
  others = nothing,
  from = "both",
  recorded = false,
  most = Infinity,
}) {
  const counts = Object.values(asked).map((all) => all.map((some) => some.map(() => 0)));
  for (const search of SEARCHES) {
    const before = shows(
      search,
      tools.map((tool, at) => {
        return { ...tool, description: withExamples(tool.description, others[at]) };
      }),
    );
    const memory = new Map();
    const find = (text) => memory.get(text) ?? memory.set(text, before(text)).get(text);
    const past = sessions.map((one) => ({
      task: one.task,
      ...session(one, recorded ? undefined : find, from),
    }));
    for (let part = 0; part < PARTS; part++) {
      const own = past.filter(({ task }) => task % PARTS !== part).slice(0, most);
      const now = learns ? shows(search, better(own, others)) : find;
      Object.values(asked).forEach((all, who) =>
        all.forEach((some, task) => {
          if (task % PARTS !== part) return;
          some.forEach(({ texts, right }, at) => {
            const isShown = texts.some((text) => now(text).some((place) => right.includes(place)));
            counts[who][task][at] += Number(isShown) / SEARCHES.length;
          });
        }),
      );
    }
  }
  return counts;
}

/** The mean of all searches of the agent, or of the tasks, whose steps count together. */
const average = (who, all) => mean(who === 0 ? all.flat() : all.map(mean));

/** 95% of the draws of whole tasks are between these. */
function interval(who, before, after) {
  let seed = 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const some = before.map((_, task) => task).filter((task) => before[task].length > 0);
  const draws = Array.from({ length: 4000 }, () => {
    const drawn = some.map(() => some[Math.floor(random() * some.length)]);
    return (
      average(
        who,
        drawn.map((at) => after[at]),
      ) -
      average(
        who,
        drawn.map((at) => before[at]),
      )
    );
  }).sort((a, b) => a - b);
  return [draws[100], draws[3899]];
}

const percent = (value) => (100 * value).toFixed(1);
const row = (cells) => console.log(`| ${cells.join(" | ")} |`);
function compare(title, before, after) {
  Object.keys(asked).forEach((name, who) => {
    const [from, to] = [before, after].map((all) =>
      average(
        who,
        all[who].filter((some) => some.length > 0),
      ),
    );
    const range = interval(who, before[who], after[who]).map(percent).join(" to ");
    row([title, name, percent(from), percent(to), `${percent(to - from)} (${range})`]);
  });
}

row(["What", "Who searches", "Before", "After", "Gain, with 95% interval"]);
row(["---", "---", "---:", "---:", "---:"]);
const plain = rates({ learns: false });
compare("As the servers are, then learned", plain, rates({}));
if (option === "--parts") {
  compare("Only from searches", plain, rates({ from: "searches" }));
  compare("Only from what the agent said", plain, rates({ from: "said" }));
  compare("From 10 sessions", plain, rates({ most: 10 }));
  compare("From 25 sessions", plain, rates({ most: 25 }));
  compare("From 50 sessions", plain, rates({ most: 50 }));
  compare("With what the agent's own search showed", plain, rates({ recorded: true }));
}
const examples = rates({ learns: false, others: given });
compare("The examples of toolcue wrap, then learned too", examples, rates({ others: given }));
