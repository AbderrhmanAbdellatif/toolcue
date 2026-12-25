import type { Hit } from "./index.js";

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
export function shares(hits: readonly Hit[]): Hit[] {
  const best = hits.reduce((best, { score }) => Math.max(best, score), 0);
  return hits.map((hit) => ({ ...hit, score: best > 0 ? f(hit.score / best) : hit.score }));
}

/** Joins what the searches found one by one and together. */
export function joined(single: readonly Hit[], together: readonly Hit[]): Hit[] {
  const found = new Map<string, Hit>();
  const place = ({ server, name }: Hit) => JSON.stringify([server, name]);
  for (const hit of single) {
    const known = found.get(place(hit)) ?? hit;
    const exact = known.exact || hit.exact;
    found.set(place(hit), { ...hit, score: Math.max(known.score, hit.score), exact });
  }
  for (const hit of together) {
    const known = found.get(place(hit)) ?? { ...hit, score: 0 };
    found.set(place(hit), { ...known, score: f(known.score + f(TOGETHER * hit.score)) });
  }
  return [...found.values()].map((hit) => ({ ...hit, score: f(hit.score / (TOGETHER + 1)) }));
}
