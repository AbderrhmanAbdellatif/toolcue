/**
 * What the past sessions of the user's agents teach about their tools. Agents say the same things
 * again when they need a tool again, so their words help to find it. They also make the same
 * mistakes again when they call it.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { prose, stem } from "../text.js";
import type { Wanted } from "./check.js";
import { isGeneral } from "./general.js";
import type { Where } from "./hosts.js";
import type { Known as Popular } from "./known.js";
import { hasForm, mistakesIn, type Mistake } from "./mistakes.js";
import type { Lesson, Session } from "./sessions.js";

/** For each phrase, in how many sessions an agent used it. */
type Phrases = Readonly<Record<string, number>>;

/** A mistake, and the day on which the sessions still showed it. */
export interface Known extends Mistake {
  readonly last: string;
}

export interface Learned {
  readonly about: string;
  /** For each agent, until when its sessions were read. */
  readonly until: Readonly<Record<string, string>>;
  /** Whether `toolcue wrap` may learn again every day. */
  readonly daily: boolean;
  /** The one agent whose sessions it may read then, if the user chose one. */
  readonly only?: string | undefined;
  /** Servers, their tools and the phrases for each. Tools without phrases say which server it is. */
  readonly servers: Readonly<Record<string, Readonly<Record<string, Phrases>>>>;
  /** Servers, their tools and what kept failing with each. */
  readonly mistakes: Readonly<Record<string, Readonly<Record<string, readonly Known[]>>>>;
}

export const ABOUT =
  "What your agents said when they needed these tools, and the mistakes that they made again and again when they called them. It is from your past sessions, by `toolcue learn`. `toolcue wrap` puts the best of it into the descriptions that your agents get. You can change or delete any of it. A mistake with an empty hint stays empty.";

/** What a tool has to say about itself. */
export interface Tool {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
}

/** So many of the last phrases of a tool are kept, and so many go into its description. */
const KEPT = 50;
const CHOSEN = 3;
/** Words of a phrase. What an agent says is longer than what it searches for. */
const LENGTH = { search: 12, said: 6 };
/** Many words count less, and two of the same worth do not need the longer phrase. */
const COST = 0.05;

/** So many hints go into the description of a tool. */
const HINTS = 3;
/** So long a mistake counts after the sessions no longer show it. */
const REMEMBERED = 90 * 24 * 3_600_000;

/** Words with which an agent talks about its own work. */
const FILLERS = new Set(
  `again alright approach attempt begin check continue different directly excellent finally first
  going good got great instead look more next now ok okay one perfect proceed quickly ready right
  see several start step sure tool tools try trying use using way work`.split(/\s+/),
);

const stemsOf = (text: string) => new Set(prose(text).map(stem));

const lastSentence = (text: string) =>
  text
    .split(/(?<=[.!?:])\s+|[。！？：]|\n+/)
    .filter((sentence) => /[\p{L}\p{N}]/u.test(sentence))
    .at(-1) ?? "";

/** An agent that writes Arabic puts "ال" and its like right before an English word. */
const ARTICLE = /^\p{Script=Arabic}+(?=[a-z])/u;

/** The words that have a capital letter although they are not the first: most often names. */
function capitals(text: string): ReadonlySet<string> {
  const [, ...others] = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  const names = others.filter((word) => /^\p{Lu}\p{Ll}+$/u.test(word));
  // In a title, all words have one.
  return new Set(names.length < others.length ? names.flatMap(prose) : []);
}

/**
 * The words of a text that may be kept: general ones, and those in the names of the server's tools.
 * So the names of people and customers, paths, numbers and secrets of a session stay out of others.
 */
export function phrase({ text, from }: Lesson, own: ReadonlySet<string>): string {
  const part = from === "said" ? lastSentence(text) : text;
  const names = capitals(part);
  const bare = prose(part).map((word) => word.replace(ARTICLE, ""));
  const words = bare.filter((word) => {
    if (from === "said" && FILLERS.has(word)) return false;
    return own.has(stem(word)) || (isGeneral(word) && !names.has(word));
  });
  return [...new Set(words)].slice(0, LENGTH[from]).join(" ");
}

/** The server and the tool in a name such as `mcp__github__create_issue`. */
function partsOf(name: string): [string, string] | undefined {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  return server === undefined || tool === undefined ? undefined : [server, tool];
}

interface Taught {
  readonly lessons: readonly Lesson[];
  readonly tools: ReadonlySet<string>;
}

/** Adds what sessions taught. A phrase counts once for each session. */
export function add(
  { servers }: Pick<Learned, "servers">,
  sessions: readonly Taught[],
): Learned["servers"] {
  const all = new Map(
    Object.entries(servers).map(([server, tools]) => [
      server,
      new Map(Object.entries(tools).map(([tool, own]) => [tool, new Map(Object.entries(own))])),
    ]),
  );
  for (const name of sessions.flatMap(({ tools }) => [...tools])) {
    const [server, tool] = partsOf(name) ?? [];
    if (server === undefined || tool === undefined) continue;
    const own = all.get(server) ?? new Map<string, Map<string, number>>();
    all.set(server, own.set(tool, own.get(tool) ?? new Map()));
  }
  const names = new Map(
    [...all].map(([server, own]) => [server, stemsOf([server, ...own.keys()].join(" "))]),
  );
  for (const { lessons } of sessions) {
    const seen = new Set<string>();
    for (const lesson of lessons) {
      const [server, tool] = partsOf(lesson.tool) ?? [];
      if (server === undefined || tool === undefined) continue;
      const words = phrase(lesson, names.get(server)!);
      const once = JSON.stringify([lesson.tool, words]);
      if (words === "" || seen.has(once)) continue;
      seen.add(once);
      const phrases = all.get(server)!.get(tool)!;
      const times = phrases.get(words) ?? 0;
      // The last one that was used is the last one in the file.
      phrases.delete(words);
      phrases.set(words, times + 1);
    }
  }
  return Object.fromEntries(
    [...all].map(([server, own]) => [
      server,
      Object.fromEntries(
        [...own].map(([tool, phrases]) => [tool, Object.fromEntries([...phrases].slice(-KEPT))]),
      ),
    ]),
  );
}

/**
 * The mistakes that the sessions show, and those from before that they do not disprove. An agent
 * that follows a hint does not make the mistake anymore, so it is not seen for a while.
 */
export function addMistakes(
  { mistakes }: Pick<Learned, "mistakes">,
  sessions: readonly Pick<Session, "made">[],
  now: Date,
): Learned["mistakes"] {
  const last = now.toISOString().slice(0, 10);
  const known = new Map(
    Object.entries(mistakes).flatMap(([server, tools]) =>
      Object.entries(tools).map(
        ([tool, own]) => [`mcp__${server}__${tool}` as string, own] as const,
      ),
    ),
  );
  const all = new Map<string, Map<string, readonly Known[]>>();
  for (const name of new Set([
    ...known.keys(),
    ...sessions.flatMap(({ made }) => [...made.keys()]),
  ])) {
    const [server, tool] = partsOf(name) ?? [];
    if (server === undefined || tool === undefined) continue;
    const calls = sessions.map(({ made }) => made.get(name) ?? []);
    const before = known.get(name) ?? [];
    const seen = mistakesIn(calls).map((mistake) => {
      const muted = before.some(({ form, hint }) => form === mistake.form && hint === "");
      return { ...mistake, ...(muted && { hint: "" }), last };
    });
    const worked = calls.flat().filter(({ failed }) => !failed);
    const kept = before.filter(
      (one) =>
        !seen.some(({ form }) => form === one.form) &&
        now.getTime() - Date.parse(one.last) < REMEMBERED &&
        !worked.some((call) => hasForm(call, one.form)),
    );
    if (seen.length + kept.length === 0) continue;
    all.set(server, (all.get(server) ?? new Map()).set(tool, [...seen, ...kept]));
  }
  return Object.fromEntries([...all].map(([server, tools]) => [server, Object.fromEntries(tools)]));
}

interface Spread {
  readonly of: (stem: string) => number;
  readonly all: number;
}
const spreads = new WeakMap<Learned["servers"], Spread>();

/** How many of the learned tools have a word in their phrases. */
export function spread(servers: Learned["servers"]): Spread {
  const known = spreads.get(servers);
  if (known !== undefined) return known;
  const counts = new Map<string, number>();
  const taught = Object.values(servers)
    .flatMap((own) => Object.values(own))
    .map((phrases) => Object.keys(phrases))
    .filter((own) => own.length > 0);
  for (const phrases of taught) {
    for (const word of stemsOf(phrases.join(" "))) counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  const made = { of: (word: string) => counts.get(word) ?? 1, all: taught.length };
  spreads.set(servers, made);
  return made;
}

/**
 * The phrases that say the most that the tool itself does not say. A word is worth more if many
 * sessions used it for this tool and few of the other tools have it.
 */
export function choose(
  { name, title = "", description }: Tool,
  phrases: Iterable<readonly [string, number]>,
  { of, all }: Spread,
): string[] {
  const says = stemsOf(`${name} ${title} ${description}`);
  const open = [...phrases]
    .map(([text, times]) => ({ text, times, words: stemsOf(text) }))
    .reverse();
  const worth = new Map<string, number>();
  for (const { words, times } of open) {
    for (const word of words) {
      if (!says.has(word)) {
        worth.set(word, (worth.get(word) ?? 0) + times * Math.log(1 + all / of(word)));
      }
    }
  }
  const chosen: string[] = [];
  while (chosen.length < CHOSEN) {
    const scores = open.map(({ words }) => {
      const sum = [...words].reduce((sum, word) => sum + (worth.get(word) ?? 0), 0);
      return sum / (1 + COST * words.size);
    });
    const best = Math.max(0, ...scores);
    if (best === 0) break;
    const [{ text, words }] = open.splice(scores.indexOf(best), 1) as [(typeof open)[number]];
    chosen.push(text);
    for (const word of words) worth.delete(word);
  }
  return chosen;
}

/** Agents write the names of servers and tools with fewer signs. */
const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "_");

/** A name of one word, such as "search", can belong to any server. */
const isTelling = (name: string) => plain(name).includes("_");

/** Whether the names of a server in the settings and in its own words are about the same. */
function same(one: string, other: string): boolean {
  const [short, long] = [plain(one), plain(other)].sort((a, b) => a.length - b.length) as [
    string,
    string,
  ];
  return short.length > 2 && long.includes(short);
}

/**
 * What the sessions call this server and its tools. It is recognized by the names of the tools,
 * because it does not know its name in the settings of the agent.
 */
function* named<Own extends Tool>(
  { servers }: Learned,
  name: string,
  tools: readonly Own[],
): Generator<[server: string, tool: string, own: Own]> {
  const listed = new Map(tools.map((tool) => [plain(tool.name), tool]));
  for (const [server, own] of Object.entries(servers)) {
    const names = Object.keys(own);
    const shared = names.filter((tool) => listed.has(plain(tool)));
    if (2 * shared.length < names.length || !(shared.some(isTelling) || same(server, name)))
      continue;
    for (const tool of shared) yield [server, tool, listed.get(plain(tool))!];
  }
}

/** The words for the tools of a server. */
export function taughtFor(learned: Learned, name: string, tools: readonly Tool[]): Wanted {
  const phrases = new Map<Tool, Map<string, number>>();
  for (const [server, from, tool] of named(learned, name, tools)) {
    const all = phrases.get(tool) ?? new Map<string, number>();
    for (const [text, times] of Object.entries(learned.servers[server]![from]!)) {
      all.set(text, (all.get(text) ?? 0) + times);
    }
    phrases.set(tool, all);
  }
  if (phrases.size === 0) return {};
  const others = spread(learned.servers);
  return Object.fromEntries(
    [...phrases]
      .map(([tool, own]) => [tool.name, choose(tool, own, others)] as const)
      .filter(([, chosen]) => chosen.length > 0),
  );
}

/**
 * How to call the tools of a server so that they do not fail as before: what the sessions of the
 * user show, and then what is known about a popular server.
 */
export function hintsFor(
  learned: Learned | undefined,
  name: string,
  tools: readonly Tool[],
  popular?: Popular,
): Wanted {
  const mistakes = new Map<string, Known[]>();
  for (const [server, from, tool] of learned ? named(learned, name, tools) : []) {
    const own = learned!.mistakes[server];
    if (own === undefined || !Object.hasOwn(own, from)) continue;
    mistakes.set(tool.name, [...(mistakes.get(tool.name) ?? []), ...own[from]!]);
  }
  return Object.fromEntries(
    tools.flatMap(({ name: tool }) => {
      const own = (mistakes.get(tool) ?? []).sort((a, b) => b.sessions - a.sessions);
      const common = Object.hasOwn(popular?.hints ?? {}, tool) ? popular!.hints![tool]! : {};
      const hints = {
        ...Object.fromEntries(own.map(({ form, hint }) => [form, hint])),
        ...common,
        ...Object.fromEntries(own.filter(({ hint }) => hint === "").map(({ form }) => [form, ""])),
      };
      const chosen = [...new Set(Object.values(hints).filter(Boolean))].slice(0, HINTS);
      return chosen.length > 0 ? [[tool, chosen]] : [];
    }),
  );
}

export const learnedFile = ({ env, home }: Where) =>
  join(env.TOOLCUE_HOME ?? join(home, ".toolcue"), "learned.json");

const entries = (value: unknown): [string, unknown][] =>
  typeof value === "object" && value !== null ? Object.entries(value) : [];

/** Keeps the values of the right type, since people may have changed the file. */
function only<Type>(value: unknown, type: "string" | "number"): Record<string, Type> {
  return Object.fromEntries(entries(value).filter(([, own]) => typeof own === type)) as Record<
    string,
    Type
  >;
}

const isKnown = (value: unknown): value is Known => {
  const own = Object.fromEntries(entries(value));
  const texts = [own.form, own.hint, own.last].every((one) => typeof one === "string");
  return texts && [own.calls, own.sessions].every((one) => typeof one === "number");
};

/** What the file holds, or nothing if there is none. */
export function readLearned(file: string): Learned | undefined {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    // A file that is there but cannot be read must not be written over.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const own = JSON.parse(text) as Record<string, unknown>;
  const { until, daily, only: agent, servers, mistakes } = own;
  const times = Object.entries(only<string>(until, "string"));
  return {
    about: ABOUT,
    until: Object.fromEntries(times.filter(([, time]) => !Number.isNaN(Date.parse(time)))),
    daily: daily === true,
    only: typeof agent === "string" ? agent : undefined,
    servers: Object.fromEntries(
      entries(servers).map(([server, tools]) => [
        server,
        Object.fromEntries(
          entries(tools).map(([tool, phrases]) => [tool, only<number>(phrases, "number")]),
        ),
      ]),
    ),
    mistakes: Object.fromEntries(
      entries(mistakes).map(([server, tools]) => [
        server,
        Object.fromEntries(
          entries(tools).map(([tool, own]) => [
            tool,
            Array.isArray(own) ? own.filter(isKnown) : [],
          ]),
        ),
      ]),
    ),
  };
}

/** Only the user may read it: it comes from private sessions. */
export function writeLearned(file: string, learned: Learned): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const next = `${file}.${process.pid}.new`;
  writeFileSync(next, `${JSON.stringify(learned, undefined, 2)}\n`, { mode: 0o600 });
  chmodSync(next, 0o600);
  renameSync(next, file);
}
