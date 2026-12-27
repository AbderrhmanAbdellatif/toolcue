import { prose, stem } from "../text.js";
import { withExamples } from "./better.js";
import { SEARCHES, type Definition, type Search } from "./searches.js";

/** What the agents find for one text. */
export interface SearchReport {
  readonly text: string;
  /** The description has this text as an example, so it does not count that it finds the tool. */
  readonly isExample: boolean;
  /** The agents that show the tool. */
  readonly foundBy: readonly string[];
  /** The tool that most of the other agents show first. */
  readonly instead: string;
}

export interface ToolReport {
  readonly server: string;
  readonly name: string;
  /** How often its searches that count show it, from 0 to 1, over all agents. */
  readonly found: number | null;
  /** The same if its description had no examples of them. */
  readonly withoutExamples: number | null;
  /** The same if its description had examples: for each search, the others. */
  readonly withExamples: number | null;
  readonly searches: readonly SearchReport[];
  /** Words of its searches that are not in its name, server, title or description. */
  readonly missingWords: readonly string[];
}

export interface Report {
  readonly found: number | null;
  readonly withoutExamples: number | null;
  /** The same if the descriptions had examples: for each search, the others of its tool. */
  readonly withExamples: number | null;
  /** How many tools of other servers were there. */
  readonly among: number;
  readonly agents: readonly AgentReport[];
  /** What the instructions of the servers change, if there are any. */
  readonly instructions: InstructionsReport | null;
  readonly tools: readonly ToolReport[];
}

export interface AgentReport {
  readonly name: string;
  /** How many tools it gives the model. */
  readonly shows: number;
  readonly found: number | null;
  readonly withExamples: number | null;
}

export interface InstructionsReport {
  readonly words: number;
  /** The agents that look for words in them, and how often they would show the tools without. */
  readonly agents: readonly { name: string; found: number | null; without: number | null }[];
}

/** For each tool, by its name or by `server/name`, what an agent may search for to find it. */
export type Wanted = Readonly<Record<string, readonly string[]>>;

/** Each round leaves out one search of every tool, to try it with the others as examples. */
const ROUNDS = 6;

const average = (values: readonly number[]) =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
const fullName = ({ server, name }: Definition) => (server ? `${server}/${name}` : name);

/** The tools of the servers that are not checked, without copies of those that are. */
export function strangers(
  tools: readonly Definition[],
  others: readonly Definition[],
): Definition[] {
  const own = new Map(tools.map((tool) => [tool.name, tool]));
  const servers = new Map<string, Definition[]>();
  for (const tool of others) {
    servers.set(tool.server, [...(servers.get(tool.server) ?? []), tool]);
  }
  return [...servers.values()].flatMap((server) => {
    const shared = server.filter(({ name }) => own.has(name)).length;
    if (shared >= 2 && 2 * shared >= server.length) return [];
    return server.filter(
      ({ name, description }) => own.get(name)?.description.trim() !== description.trim(),
    );
  });
}

/** The tool that a name in the file stands for. */
function named(tools: readonly Definition[], name: string): Definition {
  const found = tools.filter((tool) => tool.name === name || fullName(tool) === name);
  if (found.length === 1) return found[0]!;
  if (found.length === 0)
    throw new Error(`"searches" names "${name}", and no server has this tool`);
  const names = found.map((tool) => `"${fullName(tool)}"`).join(" or ");
  throw new Error(`"searches" names "${name}", and several servers have it. Write ${names}`);
}

/** The words of the texts that the tool does not have, in any of their forms. */
function missingWords({ server, name, title, description }: Definition, texts: readonly string[]) {
  const stems = (text: string) => prose(text).map(stem);
  const definition = [server, name, title, description].join(" ");
  // In lower case too: "GitHub" is read as two words, and people search for "github".
  const known = new Set([definition, definition.toLowerCase()].flatMap(stems));
  const missing = new Map<string, string>();
  for (const word of texts.flatMap((text) => text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])) {
    const own = stems(word);
    if (own.length > 0 && !own.some((one) => known.has(one) || missing.has(one))) {
      missing.set(own[0]!, word.toLowerCase());
    }
  }
  return [...missing.values()];
}

/** Finds a text that stands alone, between signs or in a line, and not one within a sentence. */
function example(text: string): RegExp {
  const words = text.trim().split(/\s+/);
  const plain = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const side = "[^\\p{L}\\p{N}\\p{M}\\s]|\\n";
  return new RegExp(`(?<=^|${side})[^\\S\\n]*${plain}[^\\S\\n]*(?=$|${side})`, "giu");
}

function withoutExamples(tool: Definition, texts: readonly string[]): Definition {
  const cut = (rest: string, text: string) => rest.replace(example(text), " ");
  return { ...tool, description: texts.reduce(cut, tool.description) };
}

/** A search and what it finds: in each agent, with the examples in the descriptions or without. */
interface Trial {
  readonly text: string;
  readonly isExample: boolean;
  readonly now: readonly Result[];
  readonly before: readonly Result[];
}

interface Result {
  readonly found: boolean;
  /** The tool in the first place. */
  readonly first: Definition | undefined;
}

function share(trials: readonly Trial[], when: "now" | "before"): number | null {
  const counted = trials.filter(({ isExample }) => !isExample);
  return average(counted.flatMap((trial) => trial[when].map(({ found }) => Number(found))));
}

/** The share for one of the agents. */
const shareOf = (trials: readonly Trial[], at: number) =>
  share(
    trials.map((trial) => ({ ...trial, now: [trial.now[at]!] })),
    "now",
  );

function describe({ text, isExample, now }: Trial, agents: readonly Search[]): SearchReport {
  const others = new Map<string, number>();
  for (const { found, first } of now) {
    if (found || first === undefined) continue;
    others.set(fullName(first), (others.get(fullName(first)) ?? 0) + 1);
  }
  const [instead] = [...others].sort(([, a], [, b]) => b - a);
  const foundBy = agents.filter((_, at) => now[at]!.found).map(({ name }) => name);
  return { text, isExample, foundBy, instead: instead?.[0] ?? "" };
}

/** Tries each search in each agent, among the tools of all servers. */
export function check(
  tools: readonly Definition[],
  wanted: Wanted,
  others: readonly Definition[],
  agents: readonly Search[] = SEARCHES,
): Report {
  const asked = new Map<Definition, readonly string[]>();
  const right = new Map<string, Set<number>>();
  for (const [name, texts] of Object.entries(wanted)) {
    const tool = named(tools, name);
    asked.set(tool, texts);
    for (const text of texts) {
      right.set(text, (right.get(text) ?? new Set()).add(tools.indexOf(tool)));
    }
  }
  const all = [...tools, ...others];
  const over = (tools: readonly Definition[], by = agents) => {
    const searches = by.map((agent) => ({ find: agent.over(tools), shows: agent.shows }));
    return (text: string) =>
      searches.map(({ find, shows }): Result => {
        const shown = find(text).slice(0, shows);
        const found = shown.some((place) => right.get(text)!.has(place));
        return { found, first: all[shown[0]!] };
      });
  };
  const isExample = (tool: Definition, text: string) => example(text).test(tool.description);
  const plain = tools.map((tool) => withoutExamples(tool, asked.get(tool) ?? []));
  const now = over(all);
  const before = plain.some(({ description }, at) => description !== tools[at]!.description)
    ? over([...plain, ...others])
    : now;

  const tried = tools.map((tool) =>
    (asked.get(tool) ?? []).map((text): Trial => ({
      text,
      isExample: isExample(tool, text),
      now: now(text),
      before: before(text),
    })),
  );
  const trials = tried.flat();
  const said = new Set(tools.map(({ instructions }) => instructions));
  const readers = agents.filter(({ readsInstructions }) => readsInstructions);
  const instructions = (): InstructionsReport => {
    const bare = tools.map((tool) => ({ ...tool, instructions: "" }));
    const find = over([...bare, ...others], readers);
    const without = trials.map((trial) => ({ ...trial, now: find(trial.text) }));
    return {
      words: [...said].flatMap((text) => text.match(/\S+/g) ?? []).length,
      agents: readers.map((agent, at) => ({
        name: agent.name,
        found: shareOf(trials, agents.indexOf(agent)),
        without: shareOf(without, at),
      })),
    };
  };
  /** The trials of each tool again, each with the other searches of its tool as examples. */
  const improved = (): Trial[][] => {
    const rounds = Math.min(ROUNDS, Math.max(0, ...tried.map(({ length }) => length)));
    const again: Trial[][] = tools.map(() => []);
    for (let round = 0; round < rounds; round++) {
      const turn = (_: unknown, at: number) => at % rounds === round;
      const hidden = new Set(tried.flatMap((own) => own.filter(turn)).map(({ text }) => text));
      const better = tools.map((tool) => {
        const texts = (asked.get(tool) ?? []).filter((text) => !hidden.has(text));
        return { ...tool, description: withExamples(tool.description, texts) };
      });
      const find = over([...better, ...others]);
      tried.forEach((own, tool) => {
        const made = own.filter(turn).map((trial) => ({ ...trial, now: find(trial.text) }));
        again[tool]!.push(...made);
      });
    }
    return again;
  };
  const then = improved();
  const thenAll = then.flat();
  return {
    found: share(trials, "now"),
    withoutExamples: share(trials, "before"),
    withExamples: share(thenAll, "now"),
    among: others.length,
    agents: agents.map(({ name, shows }, at) => ({
      name,
      shows,
      found: shareOf(trials, at),
      withExamples: shareOf(thenAll, at),
    })),
    instructions: [...said].some((text) => text.trim() !== "") ? instructions() : null,
    tools: tools.map((tool, at): ToolReport => {
      const own = tried[at]!;
      const missed = own.filter(({ now }) => now.some(({ found }) => !found));
      return {
        server: tool.server,
        name: tool.name,
        found: share(own, "now"),
        withoutExamples: share(own, "before"),
        withExamples: share(then[at]!, "now"),
        searches: own.map((trial) => describe(trial, agents)),
        missingWords: missingWords(
          tool,
          missed.map(({ text }) => text),
        ),
      };
    }),
  };
}
