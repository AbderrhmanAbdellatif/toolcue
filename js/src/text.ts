/** A folded word of a text, or a whole compound name such as `createevent`. */
export interface Word {
  readonly text: string;
  readonly compound: boolean;
  /** Whether it had a letter outside of ASCII. */
  readonly marked?: boolean;
}

const BREAK = 0;
const LOWER = 1;
const UPPER = 2;
const DIGIT = 3;
const LETTER = 4;
const MARK = 5;
const IDEOGRAPH = 6;

const MARKS = /[\u0300-\u036F\u0610-\u061A\u0640\u064B-\u065F\u0670]/;
/** Thai, Lao, Burmese and Khmer without digits and punctuation, then kana, Chinese and Korean. */
const IDEOGRAPHS =
  /[\u0E01-\u0E3A\u0E40-\u0E4E\u0E81-\u0ECE\u0EDC-\u0EDF\u1000-\u103F\u1050-\u108F\u109A-\u109D\u1780-\u17D3\u17D7\u17DC\u17DD\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;
const NUMERIC = /\p{N}/u;
const UPPERCASE = /\p{Uppercase}/u;
const LOWERCASE = /\p{Lowercase}/u;
const ALPHABETIC = /\p{Alphabetic}/u;

function kindOf(char: string): number {
  if (char < "\u0080") {
    if (char >= "a" && char <= "z") return LOWER;
    if (char >= "A" && char <= "Z") return UPPER;
    return char >= "0" && char <= "9" ? DIGIT : BREAK;
  }
  if (MARKS.test(char)) return MARK;
  if (IDEOGRAPHS.test(char)) return IDEOGRAPH;
  if (NUMERIC.test(char)) return DIGIT;
  if (UPPERCASE.test(char)) return UPPER;
  if (LOWERCASE.test(char)) return LOWER;
  return ALPHABETIC.test(char) ? LETTER : BREAK;
}

const PLAIN = new Map<string, string>();
for (const [ranges, plain] of [
  ["ÀÅàåĀąẠặ", "a"],
  ["ÆÆææ", "ae"],
  ["ÇÇççĆč", "c"],
  ["ÐÐððĎđ", "d"],
  ["ÈËèëĒěẸệ", "e"],
  ["Ĝģ", "g"],
  ["Ĥħ", "h"],
  ["ÌÏìïĨıỈị", "i"],
  ["Ĵĵ", "j"],
  ["Ķĸ", "k"],
  ["Ĺł", "l"],
  ["ÑÑññŃŋ", "n"],
  ["ÒÖØØòöøøŌőƠơỌợ", "o"],
  ["Œœ", "oe"],
  ["Ŕř", "r"],
  ["ŚšȘș", "s"],
  ["ßß", "ss"],
  ["ŢŧȚț", "t"],
  ["ÙÜùüŨųƯưỤự", "u"],
  ["Ŵŵ", "w"],
  ["ÝÝýýÿÿŶŸỲỹ", "y"],
  ["Źž", "z"],
  ["ΆΆάά", "α"],
  ["ΈΈέέ", "ε"],
  ["ΉΉήή", "η"],
  ["ΊΊΪΪίίϊϊΐΐ", "ι"],
  ["ΌΌόό", "ο"],
  ["ΎΎΫΫύύϋϋΰΰ", "υ"],
  ["ΏΏώώ", "ω"],
  ["ЀЁѐё", "е"],
  ["ЙЙЍЍййѝѝ", "и"],
  ["ЇЇїї", "і"],
  ["ЎЎўў", "у"],
  ["ЃЃѓѓ", "г"],
  ["ЌЌќќ", "к"],
  ["آأإإٱٱ", "ا"],
  ["ىىئئیی", "ي"],
  ["ةةہہ", "ه"],
  ["ؤؤ", "و"],
  ["کک", "ك"],
] as const) {
  for (let at = 0; at < ranges.length; at += 2) {
    for (let code = ranges.charCodeAt(at); code <= ranges.charCodeAt(at + 1); code++) {
      PLAIN.set(String.fromCharCode(code), plain);
    }
  }
}
for (let digit = 0; digit < 10; digit++) {
  PLAIN.set(String.fromCharCode(0x0660 + digit), String(digit));
  PLAIN.set(String.fromCharCode(0x06f0 + digit), String(digit));
}

function fold(char: string): string {
  if (char < "\u0080") return char.toLowerCase();
  return PLAIN.get(char) ?? (MARKS.test(char) ? "" : char.toLowerCase());
}

/** Whether a text has only lower case letters of ASCII. */
export const isPlain = (text: string) => /^[a-z]*$/.test(text);

const PARTS =
  /[\u3046-\u30FD][\u3099\u309A]|[\u1100-\u1112][\u1161-\u1175][\u11A8-\u11C2]?|[\uAC00-\uD7A3][\u11A8-\u11C2]/g;

/** The text with every Japanese and Korean letter in one piece, see `join` in the Rust library. */
const whole = (text: string) => text.replace(PARTS, (letter) => letter.normalize("NFC"));

/** The letters and digits of `text`, folded and joined. */
export function compact(text: string): string {
  if (isAscii(text)) return text.replace(/[^A-Za-z0-9]+/g, "").toLowerCase();
  let out = "";
  for (const char of whole(text)) {
    if (kindOf(char) !== BREAK) out += fold(char);
  }
  return out;
}

const isAscii = (text: string) => /^[\0-\x7F]*$/.test(text);

/** The words of an ASCII text, such as `HTTP` and `Server` of `HTTPServer`. */
const WORDS = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g;
/** The names of an ASCII text, with all of their words. */
const NAMES = /[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)*/g;

function wordsOf(text: string): string[] {
  const words: string[] = text.match(WORDS) ?? [];
  for (let at = 0; at < words.length; at++) {
    const word = words[at]!;
    if (word < "a") words[at] = word.toLowerCase();
  }
  return words;
}

/**
 * Splits a text into folded words.
 *
 * Names split at `_`, `-`, humps and digits, and are followed by the whole name
 * as one compound word. Scripts without spaces split into pairs.
 */
export function split(text: string): Word[] {
  const words: Word[] = [];
  if (isAscii(text)) {
    for (const name of text.match(NAMES) ?? []) {
      const own = wordsOf(name);
      for (const word of own) words.push({ text: word, compound: false });
      if (own.length > 1) words.push({ text: own.join(""), compound: true });
    }
    return words;
  }
  let word = "";
  let marked = false;
  let nameStart = 0;
  let lastIdeograph = "";

  const push = (text: string, compound: boolean) => words.push({ text, compound });
  const endWord = () => {
    if (word) words.push({ text: word, compound: false, marked });
    word = "";
    marked = false;
  };
  const endName = () => {
    if (words.length > nameStart + 1) {
      const name = words.slice(nameStart).map((w) => w.text);
      push(name.join(""), true);
    }
    nameStart = words.length;
  };

  const chars = [...whole(text)];
  const kinds = chars.map(kindOf);
  let previous = BREAK;
  for (let at = 0; at < chars.length; at++) {
    const char = chars[at]!;
    const current = kinds[at]!;
    const next = kinds[at + 1] ?? BREAK;
    if (current === MARK) {
      marked = true;
      continue;
    }
    if (current === BREAK) {
      const link = (char === "_" || char === "-") && previous !== BREAK && next !== BREAK;
      endWord();
      if (!link) endName();
    } else if (current === IDEOGRAPH) {
      const follows = previous === IDEOGRAPH;
      if (!follows) {
        endWord();
        endName();
      }
      if (follows) push(lastIdeograph + char, false);
      else if (next !== IDEOGRAPH) push(char, false);
      lastIdeograph = char;
      nameStart = words.length;
    } else {
      const hump =
        current === UPPER && (previous === LOWER || (previous === UPPER && next === LOWER));
      if (hump || (current === DIGIT) !== (previous === DIGIT)) endWord();
      marked ||= char >= "\u0080";
      word += fold(char);
    }
    previous = current;
  }
  endWord();
  endName();
  return words;
}

const length = (text: string) => [...text].length;
const endsWithAny = (word: string, endings: readonly string[]) =>
  endings.some((ending) => word.endsWith(ending));

/** Removes common English and Arabic endings, so that "creating" meets "create". */
export function stem(word: string): string {
  if (isArabic(word)) return light(word);
  if (!/^[a-z]{4,}$/.test(word)) return word;
  const short = noun(verb(plural(word)));
  return short.length > 4 && short.endsWith("e") ? short.slice(0, -1) : short;
}

/** The singular of an English word, so that "queries" is "query". */
export const singular = (word: string) => (/^[a-z]{4,}$/.test(word) ? plural(word) : word);

function plural(word: string): string {
  if (word.endsWith("ies") && word.length > 4) return word.slice(0, -3) + "y";
  if (endsWithAny(word, ["sses", "xes", "ches", "shes", "zzes"])) return word.slice(0, -2);
  if (word.endsWith("s") && !endsWithAny(word, ["ss", "us", "is"])) return word.slice(0, -1);
  return word;
}

function verb(word: string): string {
  for (const ending of ["ing", "ed"]) {
    const base = word.slice(0, -ending.length);
    if (!word.endsWith(ending) || base.length < 3 || !/[aeiouy]/.test(base)) continue;
    const last = base.at(-1)!;
    const double = last === base.at(-2) && base.length > 3 && !"aeiouylsz".includes(last);
    return double ? base.slice(0, -1) : base;
  }
  return word;
}

function noun(word: string): string {
  for (const [ending, kept] of [
    ["ation", 2],
    ["ition", 2],
    ["ator", 2],
    ["ment", 0],
    ["er", 0],
  ] as const) {
    if (!word.endsWith(ending)) continue;
    const least = ending === "ment" ? 3 : 4;
    const long = word.length + kept >= ending.length + least;
    return long ? word.slice(0, word.length - ending.length + kept) : word;
  }
  return word;
}

const isArabic = (word: string) => /^[\u0621-\u064A]/.test(word);

/** The "light10" rules for Arabic: no article, no "and", no common endings. */
function light(word: string): string {
  const cut = (starts: readonly string[], least: number) => {
    for (const start of starts) {
      const rest = word.slice(start.length);
      if (word.startsWith(start) && length(rest) >= least) return rest;
    }
    return undefined;
  };
  word = cut(["ال", "وال", "بال", "كال", "فال", "لل"], 2) ?? cut(["و"], 3) ?? word;
  for (const end of ["ها", "ان", "ات", "ون", "ين", "يه", "ه", "ي"]) {
    const rest = word.slice(0, -end.length);
    if (word.endsWith(end) && length(rest) >= 2) word = rest;
  }
  return word;
}

/**
 * The letters that the forms of an Arabic word share, after a root sign.
 *
 * Requests use verbs where descriptions use nouns. This brings "احسب"
 * (calculate) and "حساب" (calculation) together.
 */
export function root(stem: string): string | undefined {
  if (!isArabic(stem)) return undefined;
  let letters = [...stem].filter((letter) => letter !== "ا");
  if (letters.length > 3 && "تمينبلس".includes(letters[0]!)) letters.shift();
  if (letters.length > 3) letters = letters.filter((letter) => letter !== "ي");
  if (letters.length > 3 && "نلك".includes(letters.at(-1)!)) letters.pop();
  return letters.length > 2 ? "√" + letters.join("") : undefined;
}

const STOP_WORDS = new Set(
  `about all also am an and any are as at be because been but by can could did do does for from
  had has have he help her here him his how if in into is it its just let ll me my need no not of
  on or our out please re she should so some than that the their them then there these they this
  those to too up us ve very want was we were what when where which who why will with would you
  your الي ان او علي عن في مع من`.split(/\s+/),
);

/** The words of a text that say something about a tool. */
export function prose(text: string): string[] {
  if (isAscii(text)) return wordsOf(text).filter((word) => !isStopWord(word));
  const says = split(text).filter((word) => !word.compound && !isStopWord(word.text, word.marked));
  return says.map((word) => word.text);
}

/**
 * Whether a word says nothing about which tool is meant. With their marks, "iş" (job in Turkish)
 * and "thẻ" (card in Vietnamese) are not the English words "is" and "the".
 */
export function isStopWord(word: string, marked = false): boolean {
  if (marked && word.length > 1 && isAscii(word)) return false;
  return (word.length === 1 && word < "\u0080") || STOP_WORDS.has(word);
}
