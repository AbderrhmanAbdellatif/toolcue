import type { Candidate } from "./index.js";

/**
 * How a model should write its searches, for the description of a search tool or of its
 * parameter.
 *
 * The model knows that "book a table" is a calendar event, and a search by words does not. So let
 * it write what the tools do, one line for each tool, with other words for the same, and give the
 * text to `searchAll`. It asks for English words and for some in the language of the user, so that
 * tools in either of them are found.
 */
export const HOW_TO_SEARCH =
  "One search for each tool that the task needs, each on its own line: what the tool does in a " +
  "few English words, then other words for the same. Example: `create calendar event, schedule " +
  "meeting, add appointment`. If the user writes in another language, add a few words in it. " +
  "Leave out names, numbers and dates of the task.";

/** How much the score in all searches together counts, against one for the best single search. */
const TOGETHER = 2;
/** How many searches are read. More of them are no task but a mistake. */
const MOST_SEARCHES = 20;

/** Rounds to 32 bits as the Rust library does, so that both give the same scores. */
const f = Math.fround;

/** The searches of a list and their lines, without empty ones and repetitions. */
export function linesOf(searches: string | readonly string[]): string[] {
  const texts = typeof searches === "string" ? [searches] : searches;
  const lines = texts
    .flatMap((text) => text.split(/\r?\n/))
    .map((line) => {
      // A list such as "2. send message" has its numbers from the model.
      return line.trim().replace(/^[0-9]*[.)] /, "");
    });
  return [...new Set(lines)].filter(Boolean).slice(0, MOST_SEARCHES);
}

type Found = readonly Candidate[];

const bestScore = (found: Found, atLeast = 0): number =>
  found.reduce((best, { score }) => Math.max(best, score), atLeast);

const divided = (found: Found, by: number): Candidate[] =>
  found.map((tool) => ({ ...tool, score: f(tool.score / by) }));

/**
 * The scores as shares of the best one, but not of one that a `wide` tool has.
 *
 * Such a tool would make the shares of all others small in the searches that it fits best, and
 * push the tools for these searches back. It gets a share above 1 instead.
 */
export function shares(found: Found, wide: ReadonlySet<number> = new Set()): Candidate[] {
  const best = bestScore(found.filter(({ slot }) => !wide.has(slot))) || bestScore(found);
  return divided(found, best || 1);
}

/** The tools that have the best score of more than one search. */
function bestOfSeveral(single: readonly Found[]): Set<number> {
  const seen = new Set<number>();
  const twice = new Set<number>();
  for (const found of single) {
    const best = bestScore(found);
    for (const { slot, score } of found) {
      if (score >= best) (seen.has(slot) ? twice : seen).add(slot);
    }
  }
  return twice;
}

/** Joins what the searches found one by one and together. */
export function joined(single: readonly Found[], together: Found): Candidate[] {
  const wide = bestOfSeveral(single);
  const found = new Map<number, Candidate>();
  for (const tool of single.flatMap((found) => shares(found, wide))) {
    const known = found.get(tool.slot) ?? tool;
    const exact = known.exact || tool.exact;
    found.set(tool.slot, { ...tool, score: Math.max(known.score, tool.score), exact });
  }
  for (const tool of shares(together, wide)) {
    const known = found.get(tool.slot) ?? { ...tool, score: 0 };
    found.set(tool.slot, { ...known, score: f(known.score + f(TOGETHER * tool.score)) });
  }
  const all = [...found.values()];
  return divided(all, bestScore(all, TOGETHER + 1));
}
