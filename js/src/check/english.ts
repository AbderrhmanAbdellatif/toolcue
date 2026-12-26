/** The words of a text as the Rust crate `bm25` reads them, which Codex and Ratel search with. */

const STOP_WORDS = new Set(
  (
    "i me my myself we our ours ourselves you you're you've you'll you'd your yours yourself " +
    "yourselves he him his himself she she's her hers herself it it's its itself they them their " +
    "theirs themselves what which who whom this that that'll these those am is are was were be been " +
    "being have has had having do does did doing a an the and but if or because as until while of at " +
    "by for with about against between into through during before after above below to from up down " +
    "in out on off over under again further then once here there when where why how all any both each " +
    "few more most other some such no nor not only own same so than too very s t can will just don " +
    "don't should should've now d ll m o re ve y ain aren aren't couldn couldn't didn didn't doesn " +
    "doesn't hadn hadn't hasn hasn't haven haven't isn isn't ma mightn mightn't mustn mustn't needn " +
    "needn't shan shan't shouldn shouldn't wasn wasn't weren weren't won won't wouldn wouldn't"
  ).split(" "),
);

/** By the rules of Unicode, `v1.2`, `don't` and `path:line` are one word each. */
const WORD =
  /[\p{L}\p{N}_]+(?:(?:(?<=\p{L})[:.'](?=\p{L})|(?<=\p{N})[.,;'](?=\p{N}))[\p{L}\p{N}_]+)*/gu;

const LATIN: Readonly<Record<string, string>> = {
  ı: "i",
  đ: "d",
  ð: "d",
  ø: "o",
  ł: "l",
  ħ: "h",
  ß: "ss",
  æ: "ae",
  œ: "oe",
  þ: "th",
};

/** Common Chinese characters that become a stop word in Latin letters, such as "he" and "you". */
const SILENT =
  /[和码设有合参热安盒优邮吗社游案餐摄油按何友核么由马設山阿善涉删射舍河右赫陕麻膳杉蝎荷又遊尤幽參喝扇幼暗奢玛禅忧碼]/g;

/**
 * The stems of a text. The crate first writes every script in Latin letters. That is repeated for
 * accents, and other letters stay as they are, so results for them can differ a little.
 */
export function english(text: string): string[] {
  const plain = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[ıđðøłħßæœþ]/g, (letter) => LATIN[letter]!)
    .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 15))
    .replace(SILENT, " ")
    .replace(/\p{Script=Han}/gu, "$& ");
  const words = plain.match(WORD) ?? [];
  return words.filter((word) => !STOP_WORDS.has(word) && /[\p{L}\p{N}]/u.test(word)).map(stem);
}

const VOWEL = "[aeiouy]";
const DOUBLE = /(?:bb|dd|ff|gg|mm|nn|pp|rr|tt)$/;
const SHORT_END = /(?:^[aeiouy][^aeiouy]|[^aeiouy][aeiouy][^aeiouywxY])$/;

const WHOLE = new Map(
  Object.entries({
    skis: "ski",
    skies: "sky",
    dying: "die",
    lying: "lie",
    tying: "tie",
    idly: "idl",
    gently: "gentl",
    ugly: "ugli",
    early: "earli",
    only: "onli",
    singly: "singl",
    sky: "sky",
    news: "news",
    howe: "howe",
    atlas: "atlas",
    cosmos: "cosmos",
    bias: "bias",
    andes: "andes",
  }),
);
const DONE = /^(?:inning|outing|canning|herring|earring|proceed|exceed|succeed)$/;

const STEP_2: readonly (readonly [string, string])[] = [
  ["ational", "ate"],
  ["fulness", "ful"],
  ["iveness", "ive"],
  ["ization", "ize"],
  ["ousness", "ous"],
  ["biliti", "ble"],
  ["lessli", "less"],
  ["tional", "tion"],
  ["alism", "al"],
  ["aliti", "al"],
  ["ation", "ate"],
  ["entli", "ent"],
  ["fulli", "ful"],
  ["iviti", "ive"],
  ["ousli", "ous"],
  ["abli", "able"],
  ["alli", "al"],
  ["anci", "ance"],
  ["ator", "ate"],
  ["enci", "ence"],
  ["izer", "ize"],
  ["bli", "ble"],
  ["ogi", "og"],
  ["li", ""],
];

const STEP_3: readonly (readonly [string, string])[] = [
  ["ational", "ate"],
  ["tional", "tion"],
  ["alize", "al"],
  ["ative", ""],
  ["icate", "ic"],
  ["iciti", "ic"],
  ["ical", "ic"],
  ["ness", ""],
  ["ful", ""],
];

const STEP_4 = /(?:ement|able|ance|ence|ible|ment|ant|ate|ent|ion|ism|iti|ive|ize|ous|al|er|ic)$/;

const stems = new Map<string, string>();

/** The stemmer "Porter 2" of Snowball. */
function stem(word: string): string {
  const known = stems.get(word);
  if (known !== undefined) return known;
  const made = /[a-z]/.test(word) ? porter(word) : word;
  stems.set(word, made);
  return made;
}

/** Where the part after the first consonant behind a vowel begins. */
function region(word: string, from: number): number {
  for (let at = from + 1; at < word.length; at++) {
    if (isVowel(word[at - 1]!) && !isVowel(word[at]!)) return at + 1;
  }
  return word.length;
}

const isVowel = (letter: string) => "aeiouy".includes(letter);
const hasVowel = (text: string) => new RegExp(VOWEL).test(text);

function porter(original: string): string {
  if (original.length <= 2) return original;
  const whole = WHOLE.get(original);
  if (whole !== undefined) return whole;
  let word = original
    .replace(/^'/, "")
    .replace(/^y/, "Y")
    .replace(/([aeiouy])y/g, "$1Y");
  const started = /^(?:gener|commun|arsen)/.exec(word);
  const r1 = started ? started[0].length : region(word, 0);
  const r2 = region(word, r1);
  const ends = (end: string) => word.endsWith(end);
  const cut = (count: number, more = "") => {
    word = word.slice(0, word.length - count) + more;
  };

  if (ends("'s'")) cut(3);
  else if (ends("'s")) cut(2);
  else if (ends("'")) cut(1);

  if (ends("sses")) cut(2);
  else if (ends("ied") || ends("ies")) cut(word.length > 4 ? 2 : 1);
  else if (ends("s") && !ends("us") && !ends("ss") && hasVowel(word.slice(0, -2))) cut(1);

  if (DONE.test(word)) return word;

  if (ends("eedly") || ends("eed")) {
    const length = ends("eed") ? 3 : 5;
    if (word.length - length >= r1) cut(length, "ee");
  } else {
    const end = /(?:ingly|edly|ing|ed)$/.exec(word)?.[0];
    if (end !== undefined && hasVowel(word.slice(0, -end.length))) {
      cut(end.length);
      if (/(?:at|bl|iz)$/.test(word)) word += "e";
      else if (DOUBLE.test(word)) cut(1);
      else if (r1 >= word.length && SHORT_END.test(word)) word += "e";
    }
  }

  if (/.[^aeiouy][yY]$/.test(word)) cut(1, "i");

  const second = STEP_2.find(([end]) => ends(end));
  if (second !== undefined && word.length - second[0].length >= r1) {
    const before = word[word.length - second[0].length - 1] ?? "";
    const fits =
      second[0] === "ogi"
        ? before === "l"
        : second[0] === "li"
          ? /[cdeghkmnrt]/.test(before)
          : true;
    if (fits) cut(second[0].length, second[1]);
  }

  const third = STEP_3.find(([end]) => ends(end));
  if (third !== undefined && word.length - third[0].length >= r1) {
    if (third[0] !== "ative" || word.length - third[0].length >= r2) {
      cut(third[0].length, third[1]);
    }
  }

  const fourth = STEP_4.exec(word)?.[0];
  if (fourth !== undefined && word.length - fourth.length >= r2) {
    if (fourth !== "ion" || /[st]ion$/.test(word)) cut(fourth.length);
  }

  if (ends("e")) {
    const place = word.length - 1;
    if (place >= r2 || (place >= r1 && !SHORT_END.test(word.slice(0, -1)))) cut(1);
  } else if (ends("ll") && word.length - 1 >= r2) cut(1);

  return word.replace(/Y/g, "y");
}
