import { isStopWord, split, stem } from "./text.js";

/** How many requests are kept for one tool. More of them add nothing, but take time. */
const MOST_PER_TOOL = 50;
/** How many requests are kept in all, so that servers that come and go do not fill the memory. */
const MOST = 20_000;
/** How many words of a request count, for requests that hold a whole document. */
const MOST_WORDS = 100;
/** This many equal requests make a tool half as good as one whose definition says every word. */
const HALF = 2;
/** A request that shares less than one part in so many with a new one says nothing about it. */
const LEAST_SHARE = 32;
/**
 * Weights and likenesses are whole numbers of these parts, so that their sums are exact and
 * the order of learning never shows.
 */
const WEIGHT_UNIT = 1024;
const LIKENESS_UNIT = 1_048_576;
const MOST_TIMES = 65_535;
/**
 * A tool gets the higher of its two scores, from its definition and from its requests, and this
 * part of the lower one. So the definition decides between tools that answered the same.
 */
const LOWER_SCORE = Math.fround(0.1);

/** Rounds to 32 bits as the Rust library does, so that both give the same scores. */
const f = Math.fround;

/** A tool that answered a request. */
export interface Taught {
  readonly server: string;
  readonly name: string;
  /** Its requests, the one that was learned longest ago first. */
  readonly lessons: Set<Lesson>;
  /** Whether the tool is in the index. */
  here: boolean;
}

/** A request that a tool answered. */
interface Lesson {
  readonly tool: Taught;
  readonly words: ReadonlySet<Word>;
  times: number;
  /** The weight of the words that it shares with a request, during a search. */
  shared: number;
}

/** A word of these requests. */
interface Word {
  readonly text: string;
  readonly lessons: Set<Lesson>;
  /** How many tools of the index answered a request that has the word. */
  tools: number;
}

/** What the earlier requests say about a new one. */
interface Recalled {
  /** How well each tool answered requests like this one, from 0 to 1. */
  readonly strengths: ReadonlyMap<Taught, number>;
  /** The weight of each word of the request, and the tools whose requests had it. */
  readonly words: readonly { readonly weight: number; readonly tools: ReadonlySet<Taught> }[];
}

/**
 * The requests that tools answered.
 *
 * They stay when a tool is removed, because a server that connects again brings it back.
 */
export class Lessons {
  #tools = new Map<string, Map<string, Taught>>();
  #words = new Map<string, Word>();
  /** All of them, the one that was learned longest ago first. */
  #all = new Set<Lesson>();

  get size(): number {
    return this.#all.size;
  }

  /** Notes that a tool has come into the index, or has left it. */
  moved(server: string, name: string, here: boolean): void {
    const tool = this.#tools.get(server)?.get(name);
    if (!tool || tool.here === here) return;
    tool.here = here;
    const words = new Set([...tool.lessons].flatMap((lesson) => [...lesson.words]));
    for (const word of words) word.tools += here ? 1 : -1;
  }

  add(server: string, name: string, here: boolean, texts: readonly string[]): void {
    const tool = this.#tool(server, name, here);
    const words = new Set(texts.map((text) => this.#word(text)));
    let lesson = [...tool.lessons].find((known) => isSame(known.words, words));
    if (lesson) {
      lesson.times = Math.min(lesson.times + 1, MOST_TIMES);
      tool.lessons.delete(lesson);
      this.#all.delete(lesson);
    } else {
      lesson = { tool, words, times: 1, shared: 0 };
      for (const word of words) {
        if (here && !tells(tool, word)) word.tools += 1;
        word.lessons.add(lesson);
      }
    }
    tool.lessons.add(lesson);
    this.#all.add(lesson);
    if (tool.lessons.size > MOST_PER_TOOL) this.#forget(first(tool.lessons));
    else if (this.#all.size > MOST) this.#forget(first(this.#all));
  }

  /**
   * Compares a request with the earlier ones. A tool counts more for each of its requests that
   * is alike, and most for the same request. `tools` is how many the index holds.
   */
  recall(request: readonly string[], tools: number): Recalled {
    const weights: number[] = [];
    const weigh = (spread: number) => (weights[spread] ??= weight(tools, spread));
    const places = new Map<Word, number>();
    const near: Lesson[] = [];
    let size = 0;
    const words = request.map((text, place) => {
      const word = this.#words.get(text);
      const weight = weigh(word?.tools ?? 0);
      if (word) places.set(word, place);
      for (const lesson of word?.lessons ?? []) {
        if (lesson.shared === 0) near.push(lesson);
        lesson.shared += weight;
      }
      size += weight;
      return { weight, tools: new Set<Taught>() };
    });

    const sums = new Map<Taught, number>();
    for (const lesson of near) {
      const { tool, shared } = lesson;
      lesson.shared = 0;
      if (shared * LEAST_SHARE <= size) continue;
      let whole = 0;
      for (const word of lesson.words) {
        whole += weigh(word.tools);
        const place = places.get(word);
        if (place !== undefined) words[place]!.tools.add(tool);
      }
      const likeness = (shared * shared) / (size * whole);
      const times = shared === size && shared === whole ? lesson.times : 1;
      sums.set(tool, (sums.get(tool) ?? 0) + times * Math.round(likeness * LIKENESS_UNIT));
    }
    const strengths = new Map<Taught, number>();
    for (const [tool, parts] of sums) {
      const sum = f(parts / LIKENESS_UNIT);
      strengths.set(tool, f(sum / f(sum + HALF)));
    }
    return { strengths, words };
  }

  #tool(server: string, name: string, here: boolean): Taught {
    let names = this.#tools.get(server);
    if (!names) this.#tools.set(server, (names = new Map()));
    let tool = names.get(name);
    if (!tool) names.set(name, (tool = { server, name, lessons: new Set(), here }));
    return tool;
  }

  #word(text: string): Word {
    let word = this.#words.get(text);
    if (!word) this.#words.set(text, (word = { text, lessons: new Set(), tools: 0 }));
    return word;
  }

  #forget(lesson: Lesson): void {
    const { tool, words } = lesson;
    this.#all.delete(lesson);
    tool.lessons.delete(lesson);
    for (const word of words) {
      word.lessons.delete(lesson);
      if (tool.here && !tells(tool, word)) word.tools -= 1;
      if (word.lessons.size === 0) this.#words.delete(word.text);
    }
    if (tool.lessons.size > 0) return;
    const names = this.#tools.get(tool.server)!;
    names.delete(tool.name);
    if (names.size === 0) this.#tools.delete(tool.server);
  }
}

/** Whether the tool answered a request that has the word. */
function tells(tool: Taught, word: Word): boolean {
  for (const lesson of tool.lessons) if (lesson.words.has(word)) return true;
  return false;
}

function isSame(a: ReadonlySet<Word>, b: ReadonlySet<Word>): boolean {
  if (a.size !== b.size) return false;
  for (const word of a) if (!b.has(word)) return false;
  return true;
}

const first = (lessons: ReadonlySet<Lesson>): Lesson => lessons.values().next().value!;

/** How much a tool gets for its requests on top of the score of its definition. */
export function onTop(learned: number, own: number): number {
  return learned > own ? f(f(learned - own) + f(LOWER_SCORE * own)) : f(LOWER_SCORE * learned);
}

/** The square of how much a word counts that the requests of `spread` tools have. */
function weight(tools: number, spread: number): number {
  const rarity = f(Math.log(f(1 + f(f(tools + 0.5) / f(spread + 0.5)))));
  return Math.round(f(f(rarity * rarity) * WEIGHT_UNIT));
}

/** The words of a request that say what it is about. Numbers belong to one request alone. */
export function content(request: string): string[] {
  const found = new Set<string>();
  for (const { text, compound, marked } of split(request)) {
    if (compound || /^[0-9]+$/.test(text) || isStopWord(text, marked)) continue;
    found.add(stem(text));
    if (found.size === MOST_WORDS) break;
  }
  return [...found];
}
