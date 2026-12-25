import { content, Lessons, onTop } from "./lessons.js";
import { joined, linesOf, shares } from "./several.js";
import { suppliersOf, Supply, type Supplier } from "./supply.js";
import { compact, isStopWord, root, split, stem, type Word } from "./text.js";
import { read, type Tool } from "./tool.js";

export { lessons } from "./chat.js";
export { HOW_TO_SEARCH } from "./several.js";
export type { Supplier } from "./supply.js";

/**
 * A part of a tool that a word was found in, or `request` for an earlier request that the
 * tool answered.
 */
export type Field =
  | "name"
  | "server"
  | "description"
  | "param_name"
  | "param_description"
  | "param_value"
  | "request";

/** A tool that fits a request. */
export interface Hit {
  /** The name of the tool. */
  readonly name: string;
  /** The server of the tool, or an empty string. */
  readonly server: string;
  /**
   * How well the tool fits, less what earlier results already cover.
   *
   * Scores compare tools within one search, not between searches.
   */
  readonly score: number;
  /** Whether the request contains the exact name of the tool. These tools come first. */
  readonly exact: boolean;
}

/** One word that made a tool fit a request. */
export interface Reason {
  /** The indexed word, or two neighboring words, in the form used for matching. */
  readonly word: string;
  /** The part of the tool it was found in. */
  readonly field: Field;
  /** Its share of the score. */
  readonly score: number;
}

const FIELDS: readonly Field[] = [
  "name",
  "server",
  "description",
  "param_name",
  "param_description",
  "param_value",
];
const NAME = 0;
const SERVER = 1;
const DESCRIPTION = 2;
const PARAM_NAME = 3;
const PARAM_DESCRIPTION = 4;
const PARAM_VALUE = 5;

/** Rounds to 32 bits as the Rust library does, so that both give the same scores. */
const f = Math.fround;

const WEIGHTS = [1.5, 1, 1, 0.5, 0.5, 1];
const LENGTH_EFFECTS = [0.5, 0.5, 0.75, 0.5, 0.75, 0.5];
const SATURATION = f(1.6);
const PAIR_WEIGHT = f(0.4);
const PREFIX_WEIGHT = f(0.6);
/**
 * The longest beginning of an unknown word that is looked up. Tool names are not longer, and
 * without an end a DNA sequence in the request would block the search.
 */
const LONGEST_PREFIX = 128;
const OVERLAP_PENALTY = f(0.3);
const EXTRA_CANDIDATES = 40;
const COVERED_RESULTS = 50;
const MAX_COUNT = 65535;

/** How often a word stands in each field of a tool. */
type Counts = number[];

/** The tools that hold a word, or two neighboring words. */
interface Postings {
  readonly key: string;
  readonly text: string;
  slots: number[];
  counts: Counts[];
  shares: Float32Array;
  version: number;
}

interface Entry {
  readonly tool: Tool;
  readonly lengths: number[];
  readonly terms: Map<Postings, Counts>;
  readonly pairs: Map<Postings, Counts>;
}

/** One word of a request, as an indexed word that can stand for it. */
interface Clue {
  readonly postings: Postings;
  readonly weight: number;
}

/** What each tool gains from one word of a request. */
interface Gains {
  readonly slots: readonly number[];
  readonly values: Float32Array;
}

/** What each tool gains because earlier requests had this word too. */
interface Learned extends Gains {
  readonly word: string;
}

/**
 * An in-memory index of tools.
 *
 * Tools can be added, replaced and removed at any time. The result of a search
 * depends only on the tools in the index and on what it learned about them, not on the
 * order they arrived in.
 */
export class Index {
  #entries: (Entry | undefined)[] = [];
  #freeSlots: number[] = [];
  #servers = new Map<string, Map<string, number>>();
  #names = new Map<string, number[]>();
  #terms = new Map<string, Postings>();
  #pairs = new Map<string, Postings>();
  #sorted: string[] | undefined;
  #totals = FIELDS.map(() => 0);
  #averages = FIELDS.map(() => 1);
  /** Made for a server when suppliers are asked for, and kept until its tools change. */
  #supplies = new Map<string, Supply>();
  #lessons = new Lessons();
  #size = 0;
  #made = 0;
  #version = 0;

  /** The number of tools. */
  get size(): number {
    return this.#size;
  }

  /**
   * Adds one tool, a list of tools or a `tools/list` result, as MCP, OpenAI, Anthropic
   * and Gemini describe them. Replaces a tool with the same server and name.
   *
   * Returns how many tools were added. Adds nothing and throws a `TypeError` when
   * something is not a tool.
   */
  add(tools: object, server = ""): number {
    const found = read(server, tools);
    for (const tool of found) this.#insert(tool);
    return found.length;
  }

  /** Removes a tool. Returns whether it was there. */
  remove(name: string, server = ""): boolean {
    const names = this.#servers.get(server);
    const slot = names?.get(name);
    if (!names || slot === undefined) return false;
    names.delete(name);
    if (names.size === 0) this.#servers.delete(server);
    this.#forget(slot, this.#entries[slot]!);
    this.#lessons.moved(server, name, false);
    return true;
  }

  /** Removes every tool of a server. Returns how many there were. */
  removeServer(server: string): number {
    const names = [...(this.#servers.get(server)?.keys() ?? [])];
    for (const name of names) this.remove(name, server);
    return names.length;
  }

  /**
   * The best tools for a request, best first, at most `limit` of them.
   *
   * The request can be a few keywords, a full question, or one or more tool names.
   * Tools that share no word with it are left out, so the result can be empty.
   *
   * `allowed` is called with each candidate and returns whether it may appear. It runs
   * before the list is cut to `limit`.
   */
  search(request: string, limit = 5, allowed?: (hit: Hit) => boolean): Hit[] {
    if (!(limit > 0) || this.#size === 0) return [];
    const gains = this.#clues(request).map((clues) => this.#gains(clues));
    const scores = new Float32Array(this.#entries.length);
    const found: number[] = [];
    const count = (gains: readonly Gains[]) => {
      for (const { slots, values } of gains) {
        for (let at = 0; at < slots.length; at++) {
          const slot = slots[at]!;
          if (scores[slot] === 0) found.push(slot);
          scores[slot]! += values[at]!;
        }
      }
    };
    count(gains);
    const learned = this.#learned(request, scores);
    count(learned);
    gains.push(...learned);
    const exact = this.#namedIn(request);
    for (const slot of exact) if (scores[slot] === 0) found.push(slot);

    const best = new Best(limit + EXTRA_CANDIDATES);
    for (const slot of found) {
      const score = scores[slot]!;
      const named = exact.has(slot);
      if (!named && !best.takes(score)) continue;
      const { name, server } = this.#entries[slot]!.tool;
      const hit = { name, server, score, exact: named };
      if (!allowed || allowed(hit)) best.add(slot, hit);
    }
    return this.#cover(best, gains, limit);
  }

  /**
   * The best tools for several searches at once, at most `limit` of them.
   *
   * For tasks that need more than one tool: each search says what one of them does. The lines
   * of a search count as searches of their own, so the text that a model wrote as told in
   * `HOW_TO_SEARCH` can be passed as it is.
   *
   * It counts how well a tool fits all of them together, and the one that it fits best. So a
   * step that takes few words still brings its tool, and searches that are only other words for
   * the same tool do no harm. Scores are shares of the best score, between 0 and 1. `allowed`
   * works as in `search`.
   */
  searchAll(
    searches: string | readonly string[],
    limit = 5,
    allowed?: (hit: Hit) => boolean,
  ): Hit[] {
    if (!(limit > 0)) return [];
    const lines = linesOf(searches);
    const text = lines.join("\n");
    if (lines.length < 2) return shares(this.search(text, limit, allowed));
    const sharesOf = (search: string) =>
      shares(this.search(search, limit + EXTRA_CANDIDATES, allowed));
    return joined(lines.flatMap(sharesOf), sharesOf(text)).sort(bestFirst).slice(0, limit);
  }

  /**
   * Learns that this tool answered a request, for the requests to come.
   *
   * Later searches with some of the same words find the tool, also when its definition says
   * none of them. Call this when a tool that the model chose did its work, and keep the pairs
   * yourself if they are to outlast the program: what is learned lives in memory only. The
   * more of the words a new request has, and the rarer they are, the more it counts.
   *
   * A tool gets the score of its definition or the score of its earlier requests, whichever
   * is higher, and a tenth of the other. So tools that nobody has used yet lose little. The
   * last 50 different requests of a tool are kept, also while it is not in the index.
   *
   * Everyone who searches this index gets the results of what it learned. Keep one index for
   * each user, or team, whose requests may not shape the results of others.
   *
   * Returns whether the request has a word to learn from.
   */
  learn(request: string, name: string, server = ""): boolean {
    const words = content(request);
    if (words.length === 0) return false;
    this.#lessons.add(server, name, this.#servers.get(server)?.has(name) ?? false, words);
    return true;
  }

  /**
   * The tools that supply what these tools need, at most `limit` of them.
   *
   * A search for "message the team that I am late" finds `send_message`, which needs a
   * `channel_id`. The user never says one, and `list_channels`, which gives it, shares no word
   * with the request. This finds such tools, from the names and schemas alone, on the same
   * server and up to two steps back. Show them to the model after the hits.
   *
   * They list, search or read, as far as names and descriptions tell. The only others begin
   * what is missing, such as `login` for a `session_id`. None of them is one of `tools`. What
   * most of these need comes first, and ids weigh more than names and other values that a user
   * often gives. `allowed` works as in `search`.
   */
  suppliers(
    tools: readonly { readonly name: string; readonly server?: string }[],
    limit = 3,
    allowed?: (hit: Hit) => boolean,
  ): Supplier[] {
    return suppliersOf(
      tools,
      limit,
      (server) => this.#supplyOf(server),
      ({ name, server }) => !allowed || allowed({ name, server, score: 0, exact: false }),
    );
  }

  /**
   * Why a tool fits a request, strongest reason first.
   *
   * Empty when the tool is not in the index or shares no word with the request.
   */
  explain(request: string, name: string, server = ""): Reason[] {
    const slot = this.#servers.get(server)?.get(name);
    if (slot === undefined) return [];
    const reasons: Reason[] = [];
    const scores = new Float32Array(this.#entries.length);
    for (const clues of this.#clues(request)) {
      let gain = 0;
      let parts: number[] = [];
      let word = "";
      for (const { postings, weight } of clues) {
        const at = postings.slots.indexOf(slot);
        if (at < 0) continue;
        const own = f(f(weight * this.#rarity(postings)) * this.#shares(postings)[at]!);
        if (own < gain) continue;
        gain = own;
        parts = this.#parts(slot, postings.counts[at]!);
        word = postings.text;
      }
      scores[slot]! += gain;
      const sum = parts.reduce((a, b) => f(a + b), 0);
      parts.forEach((part, at) => {
        if (part > 0) reasons.push({ word, field: FIELDS[at]!, score: f(f(gain * part) / sum) });
      });
    }
    for (const { word, slots, values } of this.#learned(request, scores)) {
      const at = slots.indexOf(slot);
      if (at >= 0) reasons.push({ word, field: "request", score: values[at]! });
    }
    return reasons.sort((a, b) => b.score - a.score || compare(a.word, b.word));
  }

  #insert(tool: Tool): void {
    this.remove(tool.name, tool.server);
    const { name, server } = tool;
    const lengths = FIELDS.map(() => 0);
    const entry: Entry = { tool, lengths, terms: new Map(), pairs: new Map() };
    this.#read(entry, NAME, split(name));
    this.#read(entry, NAME, prose(tool.title));
    this.#read(entry, SERVER, split(server));
    this.#read(entry, DESCRIPTION, prose(tool.description));
    for (const param of tool.params) {
      this.#read(entry, PARAM_NAME, split(param.name));
      this.#read(entry, PARAM_DESCRIPTION, prose(param.description));
      for (const value of param.values) this.#read(entry, PARAM_VALUE, prose(value));
    }

    const slot = this.#freeSlots.pop() ?? this.#entries.length;
    this.#entries[slot] = entry;
    for (const found of [entry.terms, entry.pairs]) {
      for (const [postings, counts] of found) {
        postings.slots.push(slot);
        postings.counts.push(counts);
      }
    }
    for (const key of keysOf(entry)) {
      const slots = this.#names.get(key);
      if (slots) slots.push(slot);
      else this.#names.set(key, [slot]);
    }
    let names = this.#servers.get(server);
    if (!names) this.#servers.set(server, (names = new Map()));
    names.set(name, slot);
    this.#lessons.moved(server, name, true);
    this.#count(entry, 1);
  }

  #read(entry: Entry, field: number, words: readonly Word[]): void {
    let previous: Postings | undefined;
    for (const { text, compound } of words) {
      if (compound) {
        bump(entry.terms, this.#term(text), field);
        continue;
      }
      const short = stem(text);
      const letters = root(short);
      if (letters) bump(entry.terms, this.#term(letters), field);
      const term = this.#term(short);
      bump(entry.terms, term, field);
      entry.lengths[field]! += 1;
      if (previous) bump(entry.pairs, this.#pair(previous, term), field);
      previous = term;
    }
  }

  #term(text: string): Postings {
    let term = this.#terms.get(text);
    if (!term) {
      term = noPostings(String(this.#made++), text);
      this.#terms.set(text, term);
      this.#sorted = undefined;
    }
    return term;
  }

  #pair(a: Postings, b: Postings): Postings {
    const key = `${a.key} ${b.key}`;
    let pair = this.#pairs.get(key);
    if (!pair) this.#pairs.set(key, (pair = noPostings(key, `${a.text} ${b.text}`)));
    return pair;
  }

  #forget(slot: number, entry: Entry): void {
    this.#entries[slot] = undefined;
    this.#freeSlots.push(slot);
    for (const key of keysOf(entry)) {
      const slots = this.#names.get(key)!.filter((s) => s !== slot);
      if (slots.length > 0) this.#names.set(key, slots);
      else this.#names.delete(key);
    }
    for (const pair of entry.pairs.keys()) {
      if (isEmptyWithout(pair, slot)) this.#pairs.delete(pair.key);
    }
    for (const term of entry.terms.keys()) {
      if (!isEmptyWithout(term, slot)) continue;
      this.#terms.delete(term.text);
      this.#sorted = undefined;
    }
    this.#count(entry, -1);
  }

  #supplyOf(server: string): Supply {
    const known = this.#supplies.get(server);
    if (known) return known;
    const slots = [...(this.#servers.get(server)?.values() ?? [])];
    const tools = slots.map((slot) => this.#entries[slot]!.tool);
    const supply = new Supply(server, tools);
    if (tools.length > 0) this.#supplies.set(server, supply);
    return supply;
  }

  #count(entry: Entry, change: 1 | -1): void {
    this.#supplies.delete(entry.tool.server);
    this.#size += change;
    this.#version += 1;
    entry.lengths.forEach((length, at) => {
      this.#totals[at]! += change * length;
      this.#averages[at] = Math.max(f(f(this.#totals[at]!) / this.#size), 1);
    });
  }

  #part(slot: number, counts: Counts, at: number): number {
    if (counts[at] === 0) return 0;
    const effect = LENGTH_EFFECTS[at]!;
    const length = f(this.#entries[slot]!.lengths[at]! / this.#averages[at]!);
    return f((WEIGHTS[at]! * counts[at]!) / f(1 - effect + f(effect * length)));
  }

  #parts(slot: number, counts: Counts): number[] {
    return FIELDS.map((_, at) => this.#part(slot, counts, at));
  }

  /** How strongly each tool holds the word. Kept until the tools change. */
  #shares(postings: Postings): Float32Array {
    if (postings.version !== this.#version) {
      postings.version = this.#version;
      postings.shares = Float32Array.from(postings.slots, (slot, place) => {
        const counts = postings.counts[place]!;
        let sum = 0;
        for (let at = 0; at < FIELDS.length; at++) sum = f(sum + this.#part(slot, counts, at));
        return f(sum * f(SATURATION + 1)) / f(SATURATION + sum);
      });
    }
    return postings.shares;
  }

  #rarity({ slots }: { readonly slots: readonly number[] }): number {
    const found = slots.length;
    return f(Math.log(f(1 + f(f(this.#size - found + 0.5) / f(found + 0.5)))));
  }

  #gains(clues: readonly Clue[]): Gains {
    const all = clues.map(({ postings, weight }) => {
      const factor = f(weight * this.#rarity(postings));
      return { slots: postings.slots, values: this.#shares(postings).map((s) => factor * s) };
    });
    if (all.length === 1) return all[0]!;
    const best = new Map<number, number>();
    for (const { slots, values } of all) {
      slots.forEach((slot, at) => best.set(slot, Math.max(best.get(slot) ?? 0, values[at]!)));
    }
    return { slots: [...best.keys()], values: Float32Array.from(best.values()) };
  }

  /** What earlier requests add to these scores. */
  #learned(request: string, scores: Float32Array): Learned[] {
    if (this.#lessons.size === 0) return [];
    const texts = content(request);
    const { strengths, words } = this.#lessons.recall(texts, this.#size);
    const none = { slots: [] };
    const rarity = (text: string) => this.#rarity(this.#terms.get(text) ?? none);
    const most = f(f(SATURATION + 1) * texts.reduce((sum, text) => f(sum + rarity(text)), 0));

    const wholes = new Map<object, number>();
    for (const { weight, tools } of words) {
      for (const tool of tools) wholes.set(tool, (wholes.get(tool) ?? 0) + weight);
    }
    // Each word gets its part, so that a word which better tools cover counts less.
    return words.flatMap(({ weight, tools }, at) => {
      const slots: number[] = [];
      const values: number[] = [];
      for (const tool of tools) {
        const slot = this.#servers.get(tool.server)?.get(tool.name);
        if (slot === undefined) continue;
        const more = onTop(f(most * strengths.get(tool)!), scores[slot]!);
        if (!(more > 0)) continue;
        slots.push(slot);
        values.push(f(more * f(weight)) / f(wholes.get(tool)!));
      }
      return slots.length ? [{ word: texts[at]!, slots, values: Float32Array.from(values) }] : [];
    });
  }

  #clues(request: string): Clue[][] {
    const words = split(request);
    const onlyStopWords = words.every((w) => w.compound || isStopWord(w.text));
    const seen = new Set<Postings | string>();
    const isNew = (item: Postings | string) => !seen.has(item) && !!seen.add(item);
    const clues: Clue[][] = [];
    let previous: Postings | undefined;
    for (const { text, compound } of words) {
      if (compound) {
        const postings = this.#terms.get(text);
        if (postings && isNew(postings)) clues.push([{ postings, weight: 1 }]);
        continue;
      }
      if (!onlyStopWords && isStopWord(text)) continue;
      const short = stem(text);
      const known = this.#terms.get(short);
      const pair = previous && known && this.#pairs.get(`${previous.key} ${known.key}`);
      if (pair && isNew(pair)) clues.push([{ postings: pair, weight: PAIR_WEIGHT }]);
      previous = known;
      if (known) {
        if (isNew(known)) clues.push([{ postings: known, weight: 1 }]);
        continue;
      }
      const related = this.#related(short);
      if (related.length > 0 && isNew(short)) clues.push(related);
    }
    return clues;
  }

  /** Longer and shorter forms of a word that is not in the index. */
  #related(word: string): Clue[] {
    const letters = [...word];
    if (letters.length < 3 || /^[0-9]/.test(word)) return [];
    const found: Clue[] = [];
    const near = (postings: Postings) => {
      const length = [...postings.text].length;
      const [least, most] = [Math.min(letters.length, length), Math.max(letters.length, length)];
      found.push({ postings, weight: f(PREFIX_WEIGHT * f(least / most)) });
    };
    const sorted = (this.#sorted ??= [...this.#terms.keys()].sort());
    for (let at = firstFrom(sorted, word); sorted[at]?.startsWith(word); at++) {
      near(this.#terms.get(sorted[at]!)!);
    }
    for (let end = 4; end < Math.min(letters.length, LONGEST_PREFIX); end++) {
      const shorter = this.#terms.get(letters.slice(0, end).join(""));
      if (shorter) near(shorter);
    }
    const shared = this.#terms.get(root(word) ?? "");
    if (shared) found.push({ postings: shared, weight: PREFIX_WEIGHT });
    return found;
  }

  #namedIn(request: string): Set<number> {
    const found = new Set<number>();
    const look = (text: string) => {
      const key = compact(text);
      const bare = key.startsWith("mcp") ? key.slice(3) : "";
      for (const name of [key, bare]) {
        for (const slot of this.#names.get(name) ?? []) found.add(slot);
      }
    };
    look(request);
    for (const token of request.split(/[\p{White_Space},;"'`()[\]{}<>?!]+/u)) {
      if (split(token).length > 1) look(token);
    }
    return found;
  }

  /** Picks one tool after the other, and counts less what earlier ones already cover. */
  #cover({ slots, hits }: Best, gains: readonly Gains[], limit: number): Hit[] {
    const places = new Int32Array(this.#entries.length).fill(-1);
    slots.forEach((slot, place) => (places[slot] = place));
    const parts = slots.map(() => new Float32Array(gains.length));
    gains.forEach(({ slots, values }, word) => {
      for (let at = 0; at < slots.length; at++) {
        const place = places[slots[at]!]!;
        if (place >= 0) parts[place]![word] = values[at]!;
      }
    });

    const covered = new Float32Array(gains.length);
    const fresh = (place: number) => {
      const own = parts[place]!;
      let sum = 0;
      for (let at = 0; at < own.length; at++) {
        const twice = f(OVERLAP_PENALTY * Math.min(own[at]!, covered[at]!));
        sum = f(sum + f(own[at]! - twice));
      }
      return sum;
    };
    const left = slots.map((_, place) => place);
    const chosen: Hit[] = [];
    while (chosen.length < Math.min(limit, COVERED_RESULTS) && left.length > 0) {
      let best = 0;
      let score = fresh(left[0]!);
      for (let at = 1; at < left.length && !hits[left[0]!]!.exact; at++) {
        const other = fresh(left[at]!);
        if (other > score) [best, score] = [at, other];
      }
      const place = left.splice(best, 1)[0]!;
      parts[place]!.forEach((part, at) => (covered[at] = Math.max(covered[at]!, part)));
      chosen.push({ ...hits[place]!, score });
    }
    const rest = left.map((place) => ({ ...hits[place]!, score: fresh(place) }));
    return chosen.concat(rest.sort(bestFirst).slice(0, limit - chosen.length));
  }
}

/** The best hits so far, best first, at most `most` of them. */
class Best {
  readonly slots: number[] = [];
  readonly hits: Hit[] = [];

  constructor(readonly most: number) {}

  takes(score: number): boolean {
    const last = this.hits[this.most - 1];
    return !last || (!last.exact && score >= last.score);
  }

  add(slot: number, hit: Hit): void {
    let low = 0;
    let high = this.hits.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (bestFirst(this.hits[middle]!, hit) < 0) low = middle + 1;
      else high = middle;
    }
    this.slots.splice(low, 0, slot);
    this.hits.splice(low, 0, hit);
    if (this.hits.length > this.most) {
      this.slots.pop();
      this.hits.pop();
    }
  }
}

const noPostings = (key: string, text: string): Postings => ({
  key,
  text,
  slots: [],
  counts: [],
  shares: new Float32Array(),
  version: -1,
});

function isEmptyWithout(postings: Postings, slot: number): boolean {
  const at = postings.slots.indexOf(slot);
  postings.slots = postings.slots.toSpliced(at, 1);
  postings.counts = postings.counts.toSpliced(at, 1);
  return postings.slots.length === 0;
}

function bump(all: Map<Postings, Counts>, key: Postings, field: number): void {
  let counts = all.get(key);
  if (!counts) all.set(key, (counts = [0, 0, 0, 0, 0, 0]));
  counts[field] = Math.min(counts[field]! + 1, MAX_COUNT);
}

const prose = (text: string) => split(text).filter((w) => !w.compound && !isStopWord(w.text));

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const bestFirst = (a: Hit, b: Hit) =>
  Number(b.exact) - Number(a.exact) ||
  b.score - a.score ||
  compare(a.name, b.name) ||
  compare(a.server, b.server);

function keysOf({ tool: { name, server } }: Entry): string[] {
  const short = compact(name);
  return [...new Set([short, compact(server) + short])].filter(Boolean);
}

/** The place of the first word that does not come before `word`. */
function firstFrom(sorted: readonly string[], word: string): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle]! < word) low = middle + 1;
    else high = middle;
  }
  return low;
}
