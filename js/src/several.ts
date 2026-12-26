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

/** The scores as shares of the best one. */
export function shares(found: readonly Candidate[]): Candidate[] {
  const best = found.reduce((best, { score }) => Math.max(best, score), 0);
  return found.map((tool) => ({ ...tool, score: best > 0 ? f(tool.score / best) : tool.score }));
}

/** Joins what the searches found one by one and together. */
export function joined(single: readonly Candidate[], together: readonly Candidate[]): Candidate[] {
  const found = new Map<number, Candidate>();
  for (const tool of single) {
    const known = found.get(tool.slot) ?? tool;
    const exact = known.exact || tool.exact;
    found.set(tool.slot, { ...tool, score: Math.max(known.score, tool.score), exact });
  }
  for (const tool of together) {
    const known = found.get(tool.slot) ?? { ...tool, score: 0 };
    found.set(tool.slot, { ...known, score: f(known.score + f(TOGETHER * tool.score)) });
  }
  return [...found.values()].map((tool) => ({ ...tool, score: f(tool.score / (TOGETHER + 1)) }));
}
