/**
 * What the failed calls of an agent teach about the arguments of a tool: which forms never worked,
 * and what worked instead. Only the names and the kinds of the arguments are kept, and never what
 * was in them.
 */
import { isStopWord } from "../text.js";
import { isGeneral } from "./general.js";

/** What the arguments of a call looked like. */
export interface Form {
  /** Such as `files[].path: text`, or `head + tail` for two that were given together. */
  readonly traits: ReadonlySet<string>;
  /** The names in each object, the arguments themselves included. */
  readonly objects: readonly (readonly [path: string, names: ReadonlySet<string>])[];
}

/** Where each value of a call was. This says which later call repaired it, and is not kept. */
export type Places = ReadonlyMap<string, string>;

export interface Call extends Form {
  readonly failed: boolean;
  /** What the error names, such as `files[].path`. */
  readonly named?: ReadonlySet<string>;
  /** If a later call did the same and worked: which values were elsewhere in it. */
  readonly repair?: ReadonlyMap<string, string> | undefined;
}

export interface Mistake {
  /** What never worked, such as `icon: text`. */
  readonly form: string;
  /** What to do instead, for the agent. */
  readonly hint: string;
  readonly calls: number;
  readonly sessions: number;
}

type Raw = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Texts that servers tell apart. */
const TEXTS: readonly (readonly [RegExp, string])[] = [
  [/^\s*$/, "an empty text"],
  [/^[a-z][a-z\d+.-]*:\/\//i, "a URL"],
  [/^(?:~?\/|[a-z]:[\\/])/i, "a full path"],
  [/^\d{4}-\d\d-\d\d$/, "a date like 2026-12-31"],
  [/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/, "a time like 2026-12-31T09:30:00Z"],
  [/^-?\d+(?:\.\d+)?$/, "a number in quotes"],
  [/^[A-Z][A-Z_]+$/, "a word in capital letters"],
  [/^[a-z][a-z_]+$/, "a word in small letters"],
];
const KINDS = new Set(["null", "a list", "an object", "text", "a number", "true or false"]);

/** The kind of a value, and for a text what it looks like. */
function kindsOf(value: unknown): string[] {
  if (value === null) return ["null"];
  if (Array.isArray(value)) return ["a list"];
  if (typeof value === "object") return ["an object"];
  if (typeof value === "string") {
    const [, like] = TEXTS.find(([looks]) => looks.test(value)) ?? [];
    return like === undefined ? ["text"] : ["text", like];
  }
  return [typeof value === "number" ? "a number" : "true or false"];
}

/** Words that are common in the names of arguments, but not in what agents say. */
const NAMES = new Set(
  `alignment args axis bg brightness callout charset col cols contrast cover ctx cwd dry env fg
  filename footnote freq glob headless horizontal idx italic lang legend len limited mime minify
  modify nested opacity overwrite params pid radius recursive regex sector sha stdin subcategories
  trash ttl tz underline upsert uri utf verbose vertical`.split(/\s+/),
);

/**
 * A name of more words may be a sentence. The names in an object can come from anywhere, such as
 * those of the columns of a table.
 */
const WORDS = 5;

/** Whether a name can be kept: it looks like that of an argument, and is made of general words. */
function isPlain(name: string): boolean {
  // In a hint, the name stands between two backticks.
  if (/[\s`]/.test(name)) return false;
  const parts = name.split(/[^\p{L}\p{N}]+|(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{L})(?=\p{N})/u);
  const words = parts.filter(Boolean).map((part) => part.toLowerCase());
  const isKnown = (word: string) =>
    /^\d\d?$/.test(word) || NAMES.has(word) || isStopWord(word) || isGeneral(word);
  return words.length > 0 && words.length <= WORDS && words.every(isKnown);
}

/** So deep the names count, and so many items of a list and values of a call. */
const DEPTH = 3;
const ITEMS = 20;
const VALUES = 400;
/** Shorter values, such as "true" or "text", are the same in many calls by chance. */
const TELLING = 8;

const inside = (path: string, name: string) => (path === "" ? name : `${path}.${name}`);

/** Most calls have the same few forms, so each of these texts is kept once. */
const texts = new Map<string, string>();
function once(text: string): string {
  const known = texts.get(text);
  if (known !== undefined) return known;
  texts.set(text, text);
  return text;
}

export function formOf(input: Raw): Form & { readonly places: Places } {
  const traits = new Set<string>();
  const objects: [string, ReadonlySet<string>][] = [];
  const places = new Map<string, string>();
  const walk = (value: unknown, path: string, depth: number): void => {
    if (path !== "" && depth <= DEPTH) {
      for (const kind of kindsOf(value)) traits.add(once(`${path}: ${kind}`));
    }
    if (Array.isArray(value)) {
      for (const item of value.slice(0, ITEMS)) walk(item, `${path}[]`, depth);
    } else if (isObject(value)) {
      const names = Object.keys(value).filter(isPlain);
      if (depth < DEPTH) objects.push([once(path), new Set(names.map(once))]);
      for (const name of names) walk(value[name], inside(path, name), depth + 1);
    } else if (places.size < VALUES) {
      const text = String(value);
      if (text.length >= TELLING && !places.has(text)) places.set(text, path);
    }
  };
  walk(input, "", 0);
  const names = [...objects[0]![1]].sort();
  names.forEach((one, at) => {
    for (const other of names.slice(at + 1)) traits.add(once(`${one} + ${other}`));
  });
  return { traits, objects, places };
}

/** What an error calls the whole of the arguments. */
const WHOLE = /^(?:body|arguments|args|params|parameters|input|request)\./;
const PATH = /[\p{L}_][\p{L}\p{N}_-]*(?:\.[\p{L}\p{N}_-]+|\[\d*\])*/gu;

/** The names and paths in an error, written as the forms write them. */
export function pathsIn(error: string): Set<string> {
  // In JSON, the end of a line is "\\n".
  const paths = error.replace(/\\[nrt]/g, " ").match(PATH) ?? [];
  const plain = paths.map((path) => path.toLowerCase().replace(WHOLE, ""));
  return new Set(plain.map((path) => path.replace(/\.\d+(?=\.|\[|$)|\[\d*\]/g, "[]")));
}

/** A repair comes soon, so it is among so many of the next calls that worked. */
const SOON = 20;

/**
 * Where the values of a failed call are in the later calls that worked: in the one that has the
 * most of them. Of two paths, only the first name of their common end stays, which is what moved.
 */
export function repairOf(
  places: Places,
  later: readonly Places[],
): Map<string, string> | undefined {
  let best: Places | undefined;
  let most = 0;
  for (const other of later.slice(0, SOON)) {
    const shared = [...places.keys()].filter((value) => other.has(value)).length;
    if (shared > most) [best, most] = [other, shared];
  }
  if (best === undefined) return undefined;
  const moves = new Map<string, string>();
  for (const [value, path] of places) {
    const there = best.get(value);
    if (there === undefined || there === path) continue;
    const [from, to] = [path.split("."), there.split(".")];
    while (from.at(-1) === to.at(-1) && from.at(-2) === to.at(-2)) {
      from.pop();
      to.pop();
    }
    const [one, other] = [from, to].map((names) => names.join(".").replace(/(?:\[\])+$/, ""));
    moves.set(one!, other!);
  }
  return moves;
}

const nameOf = (path: string) => path.slice(path.lastIndexOf(".") + 1).replaceAll("[]", "");
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf(".")));

const WITHOUT = "without ";

/** Whether a call has a form. */
export function hasForm({ traits, objects }: Form, form: string): boolean {
  if (!form.startsWith(WITHOUT)) return traits.has(form);
  const path = form.slice(WITHOUT.length);
  return objects.some(([own, names]) => own === parentOf(path) && !names.has(nameOf(path)));
}

/** The names that each object has in all working calls, if enough of them have the object. */
function alwaysGiven(worked: readonly Call[]): Map<string, string[]> {
  const all = new Map<string, ReadonlySet<string>[]>();
  for (const [path, names] of worked.flatMap(({ objects }) => objects)) {
    const own = all.get(path);
    if (own === undefined) all.set(path, [names]);
    else own.push(names);
  }
  const enough = [...all].filter(([, own]) => own.length >= ENOUGH);
  return new Map(
    enough.map(([path, [first, ...others]]) => [
      path,
      [...first!].filter((name) => others.every((names) => names.has(name))),
    ]),
  );
}
const ENOUGH = 3;

/**
 * The forms that may be why a call failed. An error that names some of them is about these. A name
 * that is missing and two that do not go together count only if it does.
 */
function suspects(
  { traits, objects, named = new Set() }: Call,
  fine: ReadonlySet<string>,
  given: ReadonlyMap<string, readonly string[]>,
): { readonly forms: readonly string[]; readonly sure: boolean } {
  const missing = objects.flatMap(([path, names]) =>
    (given.get(path) ?? [])
      .filter((name) => !names.has(name))
      .map((name) => `${WITHOUT}${inside(path, name)}`),
  );
  const forms = [...new Set([...traits, ...missing])].filter((form) => !fine.has(form));
  const isNamed = (path: string) => named.has(path) || named.has(nameOf(path));
  const sure = forms.filter((form) => {
    const [paths] = form.toLowerCase().replace(WITHOUT, "").split(": ") as [string];
    return paths.split(" + ").every(isNamed);
  });
  if (sure.length > 0) return { forms: sure, sure: true };
  return { forms: forms.filter((form) => form.includes(": ")), sure: false };
}

/** A form of fewer names that is there, and does not look into a text, says more. */
const length = (form: string) =>
  (form.startsWith(WITHOUT) ? 1000 : 0) +
  (KINDS.has(form.split(": ")[1] ?? "") ? 0 : 100) +
  100 * form.split(/[.+]/).length +
  form.length;

function countsOf(votes: Iterable<string>): [value: string, times: number][] {
  const counts = new Map<string, number>();
  for (const vote of votes) counts.set(vote, (counts.get(vote) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

const code = (name: string) => `\`${name}\``;
/** So many names stand for all. */
const EXAMPLES = 2;

/** Where most of the values went that were in the wrong place. */
function moved(path: string, failed: readonly Call[]): string | undefined {
  const isIn = (from: string) => from === path || /^[.[]/.test(from.replace(path, ""));
  const moves = failed
    .flatMap(({ repair }) => [...(repair ?? [])])
    .filter(([from]) => from.startsWith(path) && isIn(from));
  const wayOf = ([from, to]: [string, string]) =>
    JSON.stringify([parentOf(from), parentOf(to), nameOf(from) === nameOf(to)]);
  const [way, times] = countsOf(moves.map(wayOf))[0] ?? ["", 0];
  if (times < SESSIONS) return undefined;
  const own = moves.filter((move) => wayOf(move) === way);
  const [from, to, isSame] = JSON.parse(way) as [string, string, boolean];
  if (!isSame) {
    const [old, better] = JSON.parse(countsOf(own.map((move) => JSON.stringify(move)))[0]![0]);
    return `use ${code(better)}, not ${code(old)}`;
  }
  const names = countsOf(own.map(([one]) => nameOf(one))).map(([name]) => code(name));
  const some = names.slice(0, EXAMPLES).join(names.length > EXAMPLES ? ", " : " and ");
  const what = names.length > EXAMPLES ? `${some} and the like` : some;
  const alone = names.length > 1 ? "as arguments of their own" : "as an argument of its own";
  const where = (path: string) => (path === "" ? alone : `inside ${code(path)}`);
  return `give ${what} ${where(to)}, not ${where(from)}`;
}

/** The kind that nearly all working calls have there. */
function otherKind(path: string, kind: string, worked: readonly Call[]): string | undefined {
  const start = `${path}: `;
  const kinds = worked.flatMap(({ traits }) =>
    [...traits]
      .filter((trait) => trait.startsWith(start))
      .map((trait) => trait.slice(start.length)),
  );
  const [better, times] =
    countsOf(kinds.filter((other) => KINDS.has(other) === KINDS.has(kind)))[0] ?? [];
  const all = kinds.filter((other) => KINDS.has(other)).length;
  if (better === undefined || times! < MOSTLY * all) return undefined;
  return `give ${code(path)} as ${better}${KINDS.has(kind) ? `, not as ${kind}` : ""}`;
}
const MOSTLY = 0.8;

/** What the agent should do instead, as far as the working calls show it. */
function hintFor(form: string, failed: readonly Call[], worked: readonly Call[]): string {
  if (form.startsWith(WITHOUT)) {
    const missing = form.slice(WITHOUT.length);
    const [whole, name] = [parentOf(missing), code(nameOf(missing))];
    return whole === "" ? `always give ${name}` : `${code(whole)} needs ${name}`;
  }
  const [path, kind] = form.split(": ") as [string, string | undefined];
  if (kind === undefined) return `never give ${path.split(" + ").map(code).join(" and ")} together`;
  const better = moved(path, failed) ?? otherKind(path, kind, worked);
  return better ?? `${code(path)} as ${kind} has always failed`;
}

/** So many sessions have to show a mistake, and chance has to be this unlikely. */
const SESSIONS = 2;
const CHANCE = 0.05;

/** The mistakes in the calls of one tool: what failed in several sessions and never worked. */
export function mistakesIn(sessions: readonly (readonly Call[])[]): Mistake[] {
  const calls = sessions.flat();
  const worked = calls.filter(({ failed }) => !failed);
  if (worked.length === 0) return [];
  const fine = new Set(worked.flatMap(({ traits }) => [...traits]));
  const given = alwaysGiven(worked);
  const share = 1 - worked.length / calls.length;
  let open = sessions.flatMap((own, session) =>
    own
      .filter(({ failed }) => failed)
      .map((call) => ({ call, session, ...suspects(call, fine, given) })),
  );
  const sessionsOf = (own: typeof open) => new Set(own.map(({ session }) => session)).size;
  const found: Mistake[] = [];
  for (;;) {
    const having = new Map<string, typeof open>();
    for (const one of open) {
      for (const form of one.forms) {
        const own = having.get(form);
        if (own === undefined) having.set(form, [one]);
        else own.push(one);
      }
    }
    const [best] = [...having]
      .map(([form, own]) => ({ form, own, sessions: sessionsOf(own) }))
      .filter(({ own, sessions }) => {
        const isSure = sessionsOf(own.filter(({ sure }) => sure)) >= SESSIONS;
        return isSure || (sessions >= SESSIONS && share ** own.length <= CHANCE);
      })
      .sort(
        (a, b) =>
          b.sessions - a.sessions || b.own.length - a.own.length || length(a.form) - length(b.form),
      );
    if (best === undefined) return found;
    const { form, own, sessions } = best;
    const failed = own.map(({ call }) => call);
    found.push({ form, hint: hintFor(form, failed, worked), calls: own.length, sessions });
    open = open.filter(({ forms }) => !forms.includes(form));
  }
}
