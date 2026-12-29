/**
 * The general words of `data/words.txt`. What comes from a private session is kept only if it is
 * made of them, so names, customers, numbers and secrets stay out.
 */
import { readFileSync } from "node:fs";
import { stem } from "../text.js";

let general:
  { readonly words: ReadonlySet<string>; readonly stems: ReadonlySet<string> } | undefined;

/** Endings that make a name such as "Carter" look like a form of "cart". */
const LIKE_A_NAME = /[eo]r$/;

/** Whether the word is on the list, in this form or in another one. */
export function isGeneral(word: string): boolean {
  if (general === undefined) {
    const text = readFileSync(new URL("../../data/words.txt", import.meta.url), "utf8");
    const words = text.split(/\s+/).filter(Boolean);
    general = { words: new Set(words), stems: new Set(words.map(stem)) };
  }
  return general.words.has(word) || (general.stems.has(stem(word)) && !LIKE_A_NAME.test(word));
}
