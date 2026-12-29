import { content, Lessons, onTop } from "./lessons.js";
import { Pairs } from "./pairs.js";
import { FIELDS as WIDTH, NONE, Postings } from "./postings.js";
import { joined, linesOf, shares } from "./several.js";
import { suppliersOf, Supply, type Supplier } from "./supply.js";
import { compact, isPlain, isStopWord, prose, root, split, stem } from "./text.js";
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
const SCORE_GROUPS = 64;

/** A word of the index, in the form used for matching. */
interface Term {
  readonly id: number;
  readonly text: string;
  /** What `root` gives for it. */
  readonly letters: string | undefined;
  /** The tools that have it, see `Postings`. */
  list: number;
}

interface Entry {
  readonly tool: Tool;
  readonly lengths: number[];
  readonly terms: Term[];
  /** The numbers of two words for each pair. */
  readonly pairs: number[];
}

/** One word of a request, as an indexed word or pair of words that can stand for it. */
interface Clue {
  readonly words: readonly Term[];
  readonly list: number;
  readonly weight: number;
}

/** What each tool gains from one word of a request: its share of the word, times a factor. */
interface Gains {
  readonly slots: Int32Array;
  readonly shares: Float32Array;
  readonly factor: number;
}

/** What each tool gains because earlier requests had this word too. */
interface Learned extends Gains {
  readonly word: string;
}

/** A tool that may be among the results. */
export interface Candidate {
  readonly slot: number;
  readonly score: number;
  readonly exact: boolean;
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
  #postings = new Postings();
  #terms = new Map<string, Term>();
  /** The words of texts as they stand, each with the one that it is indexed as. */
  #forms = new Map<string, Term>();
  #pairs = new Pairs();
  /** What the tools get for a word, by its list. Kept until the tools change. */
  #shares = new Map<number, Omit<Gains, "factor">>();
  /** All words in order, for `#inOrder`. Some may be gone, and the new ones are not there yet. */
  #sorted: string[] = [];
  #unsorted: string[] = [];
  #totals = FIELDS.map(() => 0);
  #averages = FIELDS.map(() => 1);
  /** Made for a server when suppliers are asked for, and kept until its tools change. */
  #supplies = new Map<string, Supply>();
  #lessons = new Lessons();
  #size = 0;
  #made = 0;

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
    return this.#hits(this.#find(request, limit, allowed));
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
    if (lines.length < 2) return this.#hits(shares(this.#find(text, limit, allowed)));
    const sharesOf = (search: string) =>
      shares(this.#find(search, limit + EXTRA_CANDIDATES, allowed));
    const found = joined(lines.flatMap(sharesOf), sharesOf(text));
    return this.#hits(found.sort(this.#bestFirst).slice(0, limit));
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
      for (const { words, list, weight } of clues) {
        const { slots, places } = this.#postings.read(list);
        const at = slots.indexOf(slot);
        if (at < 0) continue;
        const own = this.#parts(slot, places[at]!);
        const factor = f(weight * this.#rarity(slots.length));
        const other = f(factor * share(own.reduce((a, b) => f(a + b), 0)));
        if (other < gain) continue;
        gain = other;
        parts = own;
        word = words.map(({ text }) => text).join(" ");
      }
      scores[slot]! += gain;
      const sum = parts.reduce((a, b) => f(a + b), 0);
      parts.forEach((part, at) => {
        if (part > 0) reasons.push({ word, field: FIELDS[at]!, score: f(f(gain * part) / sum) });
      });
    }
    for (const { word, slots, shares } of this.#learned(request, scores)) {
      const at = slots.indexOf(slot);
      if (at >= 0) reasons.push({ word, field: "request", score: shares[at]! });
    }
    return reasons.sort((a, b) => b.score - a.score || compare(a.word, b.word));
  }

  /** Does the work of `search`. */
  #find(request: string, limit: number, allowed?: (hit: Hit) => boolean): Candidate[] {
    if (!(limit > 0) || this.#size === 0) return [];
    let clues = this.#clues(request);
    let gains = clues.map((clues) => this.#gains(clues));
    let scores = new Float32Array(this.#entries.length);
    let found: number[] = [];
    const count = (gains: readonly Gains[]) => {
      for (const { slots, shares, factor } of gains) {
        for (let at = 0; at < slots.length; at++) {
          const slot = slots[at]!;
          if (scores[slot] === 0) found.push(slot);
          scores[slot]! += f(factor * shares[at]!);
        }
      }
    };
    count(gains);
    const hidden = allowed ? this.#hidden(clues, scores, allowed) : new Set<Term>();
    if (hidden.size > 0) {
      clues = this.#clues(request, hidden);
      gains = clues.map((clues) => this.#gains(clues));
      [scores, found] = [new Float32Array(this.#entries.length), []];
      count(gains);
    }
    const learned = this.#learned(request, scores);
    count(learned);
    gains.push(...learned);
    const named = this.#namedIn(request);
    const best: Candidate[] = [];
    const take = (slot: number, exact: boolean) => {
      const tool = { slot, score: scores[slot]!, exact };
      if (!allowed || allowed(this.#hit(tool))) best.push(tool);
    };
    for (const slot of named) take(slot, true);
    const others = named.size > 0 ? found.filter((slot) => !named.has(slot)) : found;
    const most = limit + EXTRA_CANDIDATES;
    for (const group of byScore(others, scores)) {
      if (best.length >= most) break;
      for (const slot of group ?? []) take(slot, false);
    }
    return this.#cover(best.sort(this.#bestFirst).slice(0, most), gains, limit);
  }

  /**
   * The words of a request that only tools have which are not allowed. For the others it is as if
   * no tool had them.
   */
  #hidden(clues: readonly Clue[][], scores: Float32Array, allowed: (hit: Hit) => boolean) {
    const isOpen = (slot: number) => {
      return allowed(this.#hit({ slot, score: scores[slot]!, exact: false }));
    };
    const single = clues.flatMap(([clue, ...others]) => {
      const { words, list } = clue!;
      if (others.length > 0 || words.length > 1) return [];
      return this.#postings.read(list).slots.some(isOpen) ? [] : words;
    });
    return new Set(single);
  }

  #hit({ slot, score, exact }: Candidate): Hit {
    const { name, server } = this.#entries[slot]!.tool;
    return { name, server, score, exact };
  }

  #hits(found: readonly Candidate[]): Hit[] {
    return found.map((tool) => this.#hit(tool));
  }

  #bestFirst = (a: Candidate, b: Candidate): number => {
    const order = Number(b.exact) - Number(a.exact) || b.score - a.score;
    if (order !== 0) return order;
    const [one, other] = [this.#entries[a.slot]!.tool, this.#entries[b.slot]!.tool];
    return compare(one.name, other.name) || compare(one.server, other.server);
  };

  #insert(tool: Tool): void {
    this.remove(tool.name, tool.server);
    const { name, server } = tool;
    const slot = this.#freeSlots.pop() ?? this.#entries.length;
    const entry: Entry = { tool, lengths: FIELDS.map(() => 0), terms: [], pairs: [] };
    this.#entries[slot] = entry;
    this.#readName(slot, NAME, name);
    this.#read(slot, NAME, prose(tool.title));
    this.#readName(slot, SERVER, server);
    this.#read(slot, DESCRIPTION, prose(tool.description));
    for (const param of tool.params) {
      this.#readName(slot, PARAM_NAME, param.name);
      this.#read(slot, PARAM_DESCRIPTION, prose(param.description));
      for (const value of param.values) this.#read(slot, PARAM_VALUE, prose(value));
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

  #readName(slot: number, field: number, name: string): void {
    const single: string[] = [];
    for (const { text, compound } of split(name)) {
      if (compound) this.#countTerm(slot, field, this.#term(text));
      else single.push(text);
    }
    this.#read(slot, field, single);
  }

  #read(slot: number, field: number, words: readonly string[]): void {
    const { lengths, pairs } = this.#entries[slot]!;
    let previous: Term | undefined;
    for (const word of words) {
      let term = this.#forms.get(word);
      if (!term) this.#forms.set(word, (term = this.#term(stem(word))));
      if (term.letters) this.#countTerm(slot, field, this.#term(term.letters));
      this.#countTerm(slot, field, term);
      lengths[field]! += 1;
      if (previous) {
        const known = this.#pairs.get(previous.id, term.id);
        const list = this.#postings.count(known, slot, field);
        if (list !== known) {
          this.#pairs.set(previous.id, term.id, list);
          pairs.push(previous.id, term.id);
        }
      }
      previous = term;
    }
  }

  #countTerm(slot: number, field: number, term: Term): void {
    const list = this.#postings.count(term.list, slot, field);
    if (list === term.list) return;
    term.list = list;
    this.#entries[slot]!.terms.push(term);
  }

  #term(text: string): Term {
    let term = this.#terms.get(text);
    if (!term) {
      term = { id: this.#made++, text, letters: root(text), list: NONE };
      this.#terms.set(text, term);
      this.#unsorted.push(text);
    }
    return term;
  }

  #forget(slot: number, entry: Entry): void {
    this.#entries[slot] = undefined;
    this.#freeSlots.push(slot);
    for (const key of keysOf(entry)) {
      const slots = this.#names.get(key)!.filter((s) => s !== slot);
      if (slots.length > 0) this.#names.set(key, slots);
      else this.#names.delete(key);
    }
    for (let at = 0; at < entry.pairs.length; at += 2) {
      const [first, second] = [entry.pairs[at]!, entry.pairs[at + 1]!];
      const list = this.#postings.without(this.#pairs.get(first, second), slot);
      this.#pairs.set(first, second, list);
    }
    const words = this.#terms.size;
    for (const term of entry.terms) {
      term.list = this.#postings.without(term.list, slot);
      if (term.list === NONE) this.#terms.delete(term.text);
    }
    if (this.#terms.size < words) this.#forms.clear();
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
    if (this.#shares.size > 0) this.#shares.clear();
    this.#size += change;
    entry.lengths.forEach((length, at) => {
      this.#totals[at]! += change * length;
      this.#averages[at] = Math.max(f(f(this.#totals[at]!) / this.#size), 1);
    });
  }

  /** What a tool gets for a word in each field. */
  #parts(slot: number, place: number): number[] {
    const { lengths } = this.#entries[slot]!;
    const parts = [0, 0, 0, 0, 0, 0];
    for (let at = 0; at < WIDTH; at++) {
      const count = this.#postings.counted(place, at);
      if (count === 0) continue;
      const effect = LENGTH_EFFECTS[at]!;
      const length = f(lengths[at]! / this.#averages[at]!);
      parts[at] = f((WEIGHTS[at]! * count) / f(1 - effect + f(effect * length)));
    }
    return parts;
  }

  #sharesOf(list: number): Omit<Gains, "factor"> {
    let known = this.#shares.get(list);
    if (!known) {
      const { slots, places } = this.#postings.read(list);
      const shares = new Float32Array(slots.length);
      for (let at = 0; at < slots.length; at++) {
        const parts = this.#parts(slots[at]!, places[at]!);
        shares[at] = share(parts.reduce((a, b) => f(a + b), 0));
      }
      this.#shares.set(list, (known = { slots, shares }));
    }
    return known;
  }

  /** How much a word counts that so many tools have. */
  #rarity(found: number): number {
    return f(Math.log(f(1 + f(f(this.#size - found + 0.5) / f(found + 0.5)))));
  }

  #gains(clues: readonly Clue[]): Gains {
    const all = clues.map(({ list, weight }) => {
      const { slots, shares } = this.#sharesOf(list);
      return { slots, shares, factor: f(weight * this.#rarity(slots.length)) };
    });
    if (all.length === 1) return all[0]!;
    const best = new Map<number, number>();
    for (const { slots, shares, factor } of all) {
      for (let at = 0; at < slots.length; at++) {
        const gain = f(factor * shares[at]!);
        if (gain > (best.get(slots[at]!) ?? 0)) best.set(slots[at]!, gain);
      }
    }
    const slots = Int32Array.from(best.keys());
    return { slots, shares: Float32Array.from(best.values()), factor: 1 };
  }

  /** What earlier requests add to these scores. */
  #learned(request: string, scores: Float32Array): Learned[] {
    if (this.#lessons.size === 0) return [];
    const texts = content(request);
    const { strengths, words } = this.#lessons.recall(texts, this.#size);
    const rarity = (text: string) => {
      const term = this.#terms.get(text);
      return this.#rarity(term ? this.#sharesOf(term.list).slots.length : 0);
    };
    const most = f(f(SATURATION + 1) * texts.reduce((sum, text) => f(sum + rarity(text)), 0));

    const wholes = new Map<object, number>();
    for (const { weight, tools } of words) {
      for (const tool of tools) wholes.set(tool, (wholes.get(tool) ?? 0) + weight);
    }
    // Each word gets its part, so that a word which better tools cover counts less.
    return words.flatMap(({ weight, tools }, at) => {
      const slots: number[] = [];
      const shares: number[] = [];
      for (const tool of tools) {
        const slot = this.#servers.get(tool.server)?.get(tool.name);
        if (slot === undefined) continue;
        const more = onTop(f(most * strengths.get(tool)!), scores[slot]!);
        if (!(more > 0)) continue;
        slots.push(slot);
        shares.push(f(more * f(weight)) / f(wholes.get(tool)!));
      }
      if (slots.length === 0) return [];
      const own = { slots: Int32Array.from(slots), shares: Float32Array.from(shares) };
      return [{ word: texts[at]!, ...own, factor: 1 }];
    });
  }

  /** The words of the request that tools have, without the hidden ones, and the pairs of them. */
  #clues(request: string, hidden?: ReadonlySet<Term>): Clue[][] {
    const words = split(request);
    const onlyStopWords = words.every((w) => w.compound || isStopWord(w.text, w.marked));
    const seen = new Set<Term | number | string>();
    const isNew = (item: Term | number | string) => !seen.has(item) && !!seen.add(item);
    const clues: Clue[][] = [];
    let previous: Term | undefined;
    for (const { text, compound, marked } of words) {
      if (compound) {
        const term = this.#terms.get(text);
        if (term && isNew(term)) clues.push([clueOf(term, 1)]);
        continue;
      }
      if (!onlyStopWords && isStopWord(text, marked)) continue;
      const short = stem(text);
      const term = this.#terms.get(short);
      const known = term && hidden?.has(term) ? undefined : term;
      if (previous && known) {
        const list = this.#pairs.get(previous.id, known.id);
        if (list !== NONE && isNew(list)) {
          clues.push([{ words: [previous, known], list, weight: PAIR_WEIGHT }]);
        }
      }
      previous = known;
      if (known) {
        if (isNew(known)) clues.push([clueOf(known, 1)]);
        continue;
      }
      const related = this.#related(short);
      if (related.length > 0 && isNew(short)) clues.push(related);
    }
    return clues;
  }

  /** All words in order, and maybe some that are gone. To put in a few new ones takes little time. */
  #inOrder(): readonly string[] {
    const [known, added] = [this.#sorted, this.#unsorted];
    if (added.length === 0 && known.length <= 2 * this.#terms.size) return known;
    this.#unsorted = [];
    if (added.length > known.length / 4 || known.length > 2 * this.#terms.size) {
      return (this.#sorted = [...this.#terms.keys()].sort());
    }
    const words: string[] = [];
    let from = 0;
    for (const word of added.sort()) {
      const to = firstFrom(known, word);
      while (from < to) words.push(known[from++]!);
      // A word that was gone has kept its place.
      if (known[to] !== word && words.at(-1) !== word) words.push(word);
    }
    while (from < known.length) words.push(known[from++]!);
    return (this.#sorted = words);
  }

  /** Longer and shorter forms of a word that is not in the index. */
  #related(word: string): Clue[] {
    const letters = [...word];
    if (letters.length < 3 || /^[0-9]/.test(word)) return [];
    const found: Clue[] = [];
    const near = (term: Term | undefined) => {
      if (!term) return;
      const length = [...term.text].length;
      const [least, most] = [Math.min(letters.length, length), Math.max(letters.length, length)];
      found.push(clueOf(term, f(PREFIX_WEIGHT * f(least / most))));
    };
    const sorted = this.#inOrder();
    for (let at = firstFrom(sorted, word); sorted[at]?.startsWith(word); at++) {
      near(this.#terms.get(sorted[at]!));
    }
    for (let end = 4; end < Math.min(letters.length, LONGEST_PREFIX); end++) {
      near(this.#terms.get(letters.slice(0, end).join("")));
    }
    const shared = this.#terms.get(root(word) ?? "");
    if (shared) found.push(clueOf(shared, PREFIX_WEIGHT));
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
      if (!isPlain(token) && split(token).length > 1) look(token);
    }
    return found;
  }

  /** Picks one tool after the other, and counts less what earlier ones already cover. */
  #cover(found: readonly Candidate[], gains: readonly Gains[], limit: number): Candidate[] {
    const width = gains.length;
    const places = new Int32Array(this.#entries.length);
    found.forEach(({ slot }, place) => (places[slot] = place + 1));
    const parts = new Float32Array(found.length * width);
    gains.forEach(({ slots, shares, factor }, word) => {
      for (let at = 0; at < slots.length; at++) {
        const place = places[slots[at]!]! - 1;
        if (place >= 0) parts[place * width + word] = factor * shares[at]!;
      }
    });

    const covered = new Float32Array(width);
    const fresh = (place: number) => {
      let sum = 0;
      for (let word = 0; word < width; word++) {
        const part = parts[place * width + word]!;
        sum = f(sum + f(part - f(OVERLAP_PENALTY * Math.min(part, covered[word]!))));
      }
      return sum;
    };
    // The score of a tool only falls while others are picked, so its last one says whether it can
    // still be the best.
    const scores = found.map(({ score }) => score);
    const left = found.map((_, place) => place);
    const chosen: Candidate[] = [];
    while (chosen.length < Math.min(limit, COVERED_RESULTS) && left.length > 0) {
      let best = 0;
      let score = fresh(left[0]!);
      for (let at = 1; at < left.length && !found[left[0]!]!.exact; at++) {
        const place = left[at]!;
        if (scores[place]! <= score) continue;
        const other = (scores[place] = fresh(place));
        if (other > score) [best, score] = [at, other];
      }
      const place = left.splice(best, 1)[0]!;
      for (let word = 0; word < width; word++) {
        covered[word] = Math.max(covered[word]!, parts[place * width + word]!);
      }
      chosen.push({ ...found[place]!, score });
    }
    if (chosen.length === limit) return chosen;
    const rest = left.map((place) => ({ ...found[place]!, score: fresh(place) }));
    return chosen.concat(rest.sort(this.#bestFirst).slice(0, limit - chosen.length));
  }
}

/**
 * Tools in groups, the ones with the highest scores first. A search needs only the first groups,
 * and to sort all tools would take longer. Some groups have no tool.
 */
function byScore(slots: readonly number[], scores: Float32Array): (number[] | undefined)[] {
  let best = 0;
  for (const slot of slots) best = Math.max(best, scores[slot]!);
  const groups: (number[] | undefined)[] = [];
  for (const slot of slots) {
    const below = 1 - scores[slot]! / best;
    (groups[Math.floor(below * SCORE_GROUPS)] ??= []).push(slot);
  }
  return groups;
}

const clueOf = (term: Term, weight: number): Clue => ({ words: [term], list: term.list, weight });

/** The share of a word that a tool gets for what its fields add up to. */
const share = (sum: number) => f(f(sum * f(SATURATION + 1)) / f(SATURATION + sum));

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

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
