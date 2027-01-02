import { createHash } from "node:crypto";
import { english } from "./english.js";

/** A tool of an MCP server, as a client lists it. */
export interface Definition {
  /** The name of the server in the client. */
  readonly server: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly schema: Schema;
  /** What the server says about itself when a client connects. */
  readonly instructions: string;
}

export type Schema = Readonly<Record<string, unknown>>;

/** The tool search of an agent or a framework, repeated from its source. */
export interface Search {
  readonly name: string;
  /** How many tools the model gets if it does not say how many it wants. */
  readonly shows: number;
  /** The version and the file with the original. */
  readonly source: string;
  /** Whether it looks for words in the instructions of the server too, for each of its tools. */
  readonly readsInstructions?: true;
  /** Reads the tools, and gives the places of those that fit a text, best first. */
  readonly over: (tools: readonly Definition[]) => (text: string) => number[];
}

type Words = readonly string[];
type Scores = ReadonlyMap<number, number>;

const isObject = (value: unknown): value is Schema =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const textIn = (schema: unknown, key: string) =>
  isObject(schema) && typeof schema[key] === "string" ? (schema[key] as string) : "";
const parameters = ({ schema }: Definition): [string, unknown][] =>
  isObject(schema.properties) ? Object.entries(schema.properties) : [];

/** Reads each tool once, because the tools around the checked ones stay the same. */
function once<T>(read: (tool: Definition) => T): (tool: Definition) => T {
  const known = new WeakMap<Definition, { readonly made: T }>();
  return (tool) => {
    const before = known.get(tool);
    if (before !== undefined) return before.made;
    const made = read(tool);
    known.set(tool, { made });
    return made;
  };
}

const counts = new WeakMap<Words, ReadonlyMap<string, number>>();

function countsOf(words: Words): ReadonlyMap<string, number> {
  const known = counts.get(words);
  if (known !== undefined) return known;
  const made = new Map<string, number>();
  for (const word of words) made.set(word, (made.get(word) ?? 0) + 1);
  counts.set(words, made);
  return made;
}

const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
const inOrder = (a: number, b: number) => a - b;

function best(scores: Scores, ties: (a: number, b: number) => number = inOrder): number[] {
  return [...scores]
    .filter(([, score]) => score > 0)
    .sort(([a, x], [b, y]) => y - x || ties(a, b))
    .map(([place]) => place);
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byName = (names: readonly string[]) => (a: number, b: number) =>
  compare(names[a]!, names[b]!) || a - b;

/** BM25. The scores are in the order in which the words of the text find the tools. */
function bm25(tools: readonly Words[], k1: number, b: number): (words: Iterable<string>) => Scores {
  const own = tools.map(countsOf);
  const average = mean(tools.map(({ length }) => length)) || 1;
  const known = new Map<string, readonly (readonly [place: number, worth: number])[]>();
  const having = (word: string) => {
    const before = known.get(word);
    if (before !== undefined) return before;
    const places = own.flatMap((counts, at) => (counts.has(word) ? [at] : []));
    const rarity = Math.log(1 + (own.length - places.length + 0.5) / (places.length + 0.5));
    const worth = places.map((place) => {
      const count = own[place]!.get(word)!;
      const norm = k1 * (1 - b + (b * tools[place]!.length) / average);
      return [place, (rarity * count * (k1 + 1)) / (count + norm)] as const;
    });
    known.set(word, worth);
    return worth;
  };
  return (words) => {
    const scores = new Float64Array(own.length);
    const found: number[] = [];
    for (const word of words) {
      for (const [place, worth] of having(word)) {
        if (scores[place] === 0) found.push(place);
        scores[place]! += worth;
      }
    }
    return new Map(found.map((place) => [place, scores[place]!]));
  };
}

/** Remembers what a word is worth for a tool, because each change is tried with the same words. */
function perWord(worth: (word: string) => number): (word: string) => number {
  const known = new Map<string, number>();
  return (word) => {
    let value = known.get(word);
    if (value === undefined) {
      if (known.size >= 1000) known.clear();
      value = worth(word);
      known.set(word, value);
    }
    return value;
  };
}

/** A search that only counts, and needs nothing from the other tools. */
function counted<Parts>(
  read: (tool: Definition) => Parts,
  words: (text: string) => Words,
  points: (parts: Parts, word: string) => number,
  name?: (tool: Definition) => string,
): Search["over"] {
  const worth = once((tool) => {
    const parts = read(tool);
    return perWord((word) => points(parts, word));
  });
  return (tools) => {
    const own = tools.map(worth);
    const ties = name && byName(tools.map(name));
    return (text) => {
      const asked = words(text);
      const scores = new Map<number, number>();
      own.forEach((worth, place) => {
        let score = 0;
        for (const word of asked) score += worth(word);
        scores.set(place, score);
      });
      return best(scores, ties);
    };
  };
}

const splitCase = (text: string) => text.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
const joined =
  (separator: string) =>
  ({ server, name }: Definition) =>
    server ? `${server}${separator}${name}` : name;
const mcpName = ({ server, name }: Definition) => (server ? `mcp__${server}__${name}` : name);

const codexText = once((tool) => {
  const { name, title, description, instructions } = tool;
  const server = tool.server || "tools";
  const own = name.replace(/[^A-Za-z0-9_-]/g, "_");
  const params = parameters(tool).map(([param]) => param);
  const names = [`mcp__${server}${own}`, own, name, server];
  return english([...names, title, description, instructions, ...params].join(" "));
});

const codex: Search = {
  name: "Codex",
  shows: 8,
  source: "openai/codex@2c3aa99 codex-rs/core/src/tools/handlers/mcp.rs",
  readsInstructions: true,
  over: (tools) => {
    const score = bm25(tools.map(codexText), 1.2, 0.75);
    return (text) => best(score(english(text)));
  },
};

const ratelText = once(({ name, description, schema }) => {
  const parts: string[] = [];
  const identifier = (text: string) => {
    const split = text.replace(/_/g, " ").replace(/(?<=\p{Ll})(?=\p{Lu})/gu, " ");
    parts.push(text);
    if (split !== text) parts.push(split);
  };
  const flatten = (value: unknown) => {
    if (!isObject(value)) return;
    if (isObject(value.properties)) {
      for (const [param, own] of Object.entries(value.properties)) {
        identifier(param);
        parts.push(textIn(own, "description"));
        const values = isObject(own) && Array.isArray(own.enum) ? own.enum : [];
        parts.push(...values.filter((one) => typeof one === "string"));
        flatten(own);
      }
    }
    flatten(value.items);
  };
  identifier(name);
  parts.push(description);
  flatten(schema);
  return english(parts.join(" "));
});

const ratel: Search = {
  name: "Ratel",
  shows: 5,
  source: "ratel-ai-core 0.12.0-rc.7, without its embedding model",
  over: (tools) => {
    const score = bm25(tools.map(ratelText), 0.9, 0.4);
    return (text) => best(score(new Set(english(text))));
  },
};

const PI_STOP_WORDS = new Set(
  "a an and are as at be by for from in is it of on or that the this to with".split(" "),
);
const segments = new Intl.Segmenter(undefined, { granularity: "word" });
const wordsIn = (text: string) =>
  Array.from(segments.segment(text)).flatMap(({ segment, isWordLike }) =>
    isWordLike ? [segment] : [],
  );

function piWords(text: string): string[] {
  const plain = splitCase(text.normalize("NFC"))
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ");
  const words = /^[a-z0-9 ]*$/.test(plain) ? plain.split(" ") : wordsIn(plain);
  return words
    .filter((word) => word !== "" && !PI_STOP_WORDS.has(word))
    .map((word) => (/^[a-z0-9]+$/.test(word) ? piStem(word) : word));
}

function piStem(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(?:ches|shes|sses|xes|zes)$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/** The part of a schema that a `$ref` within it names. */
function referred(reference: string, root: Schema): unknown {
  if (reference !== "#" && !reference.startsWith("#/")) return undefined;
  let found: unknown = root;
  for (const part of reference.slice(2).split("/").filter(Boolean)) {
    if (!isObject(found)) return undefined;
    try {
      found = found[decodeURIComponent(part).replaceAll("~1", "/").replaceAll("~0", "~")];
    } catch {
      return undefined;
    }
  }
  return found;
}

function schemaText(schema: unknown, root: Schema, seen: Set<unknown>, parts: string[]): string[] {
  if (!isObject(schema)) return parts;
  if (typeof schema.$ref === "string") {
    const target = referred(schema.$ref, root);
    if (isObject(target) && !seen.has(target)) {
      seen.add(target);
      schemaText(target, root, seen, parts);
    }
  }
  parts.push(textIn(schema, "description"));
  if (isObject(schema.properties)) {
    for (const [name, property] of Object.entries(schema.properties)) {
      parts.push(name);
      schemaText(property, root, seen, parts);
    }
  }
  schemaText(schema.items, root, seen, parts);
  for (const key of ["anyOf", "oneOf", "allOf"]) {
    const variants = schema[key];
    if (Array.isArray(variants)) {
      for (const variant of variants) schemaText(variant, root, seen, parts);
    }
  }
  return parts;
}

const plainName = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_$]/g, "_");

/** Whether model providers accept the name of a parameter. */
export const isPlainName = (name: string) => /^[A-Za-z0-9_.-]{1,64}$/.test(name);
/** Parts of a schema that hold values and no schemas. */
export const VALUES = ["const", "enum", "default", "examples"];

/** Whether every parameter has a name that model providers accept. Pi leaves out all other tools. */
export function hasPlainParameters(schema: unknown): boolean {
  if (Array.isArray(schema)) return schema.every(hasPlainParameters);
  if (!isObject(schema)) return true;
  return Object.entries(schema).every(([key, value]) => {
    if (key === "properties" && isObject(value)) {
      return Object.entries(value).every(
        ([name, own]) => isPlainName(name) && hasPlainParameters(own),
      );
    }
    return VALUES.includes(key) || hasPlainParameters(value);
  });
}

const piTool = once((tool) => {
  const { schema, server, description, instructions } = tool;
  const name = mcpName(tool);
  const words = piWords(
    [description, ...schemaText(schema, schema, new Set([schema]), [])].join(" "),
  );
  return {
    name: plainName(name),
    names: new Set(piWords(name)),
    local: [...new Set(piWords(name.split("__").at(-1)!))],
    words,
    counts: countsOf(words),
    server: new Set(server ? piWords(`mcp__${server} ${instructions}`) : []),
    usable: hasPlainParameters(schema),
  };
});

const pi: Search = {
  name: "Pi",
  shows: 8,
  source: "@earendil-works/pi-codemode 1.11.0 dist/ranking.js",
  readsInstructions: true,
  over: (tools) => {
    const own = tools
      .map((tool, place) => ({ place, ...piTool(tool) }))
      .filter(({ usable }) => usable);
    const average = mean(own.map(({ words }) => words.length)) || 1;
    const rarities = new Map<string, number>();
    const rarityOf = (word: string) => {
      const known = rarities.get(word);
      if (known !== undefined) return known;
      let having = 0;
      for (const { names, counts, server } of own) {
        if (names.has(word) || counts.has(word) || server.has(word)) having++;
      }
      const rarity = Math.log(1 + (own.length - having + 0.5) / (having + 0.5));
      rarities.set(word, rarity);
      return rarity;
    };
    return (text) => {
      const asked = [...new Set(piWords(text))];
      const rarity = asked.map(rarityOf);
      const whole = rarity.reduce((sum, value) => sum + value, 0);
      const query = plainName(text);
      const found = own.map(({ place, name, names, local, words, counts, server }) => {
        const norm = 1.2 * (0.25 + (0.75 * words.length) / average);
        let score = 0;
        let covered = 0;
        asked.forEach((word, at) => {
          const count = counts.get(word) ?? 0;
          const weight =
            (names.has(word) ? 3 : 0) +
            (server.has(word) ? 0.5 : 0) +
            (count * 2.2) / (count + norm);
          if (weight > 0) covered++;
          score += rarity[at]! * weight;
        });
        if (score > 0 && local.length > 0 && local.every((word) => asked.includes(word))) {
          score += whole;
        }
        return { place, score, covered, exact: name === query || name.endsWith(`__${query}`) };
      });
      return found
        .filter(({ score }) => score > 0)
        .sort(
          (a, b) => Number(b.exact) - Number(a.exact) || b.covered - a.covered || b.score - a.score,
        )
        .map(({ place }) => place);
    };
  },
};

function openCodeSplit(text: string): string[] {
  const lower = splitCase(text).normalize("NFC").toLowerCase();
  if (/^[\x00-\x7f]*$/.test(lower)) return lower.split(/[^a-z0-9]+/).filter(Boolean);
  return wordsIn(lower)
    .flatMap((word) => word.split(/[^\p{L}\p{M}\p{N}]+/u))
    .filter(Boolean);
}

function openCodeStem(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(?:ss|sh|ch|x|z|us)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 2 && word.endsWith("s") && !/(?:ss|us|is)$/.test(word))
    return word.slice(0, -1);
  return word;
}

const openCodeWords = (text: string) =>
  [
    ...openCodeSplit(text),
    ...(text.match(/[A-Za-z0-9]*[a-z0-9][A-Z][A-Za-z0-9]*/g) ?? []).map((word) =>
      word.toLowerCase(),
    ),
  ].map(openCodeStem);

const OPEN_CODE_WEIGHTS = [3, 2, 1, 0.3];

const openCodeTool = once((tool) => {
  const path = joined(".")(tool).split(".").filter(Boolean);
  const name = path.at(-1) ?? "";
  const fields = [
    [name],
    path.slice(0, -1),
    [tool.description],
    parameters(tool).map(([param]) => param),
  ].map((texts) => texts.flatMap(openCodeWords));
  return { path: path.join("."), fields, brevity: 0.5 / Math.max(1, openCodeSplit(name).length) };
});

const openCode: Search = {
  name: "OpenCode",
  shows: 10,
  source: "@opencode/codemode 2.6.7 dist/codemode/tool-runtime.js",
  over: (tools) => {
    const own = tools.map(openCodeTool);
    const averages = OPEN_CODE_WEIGHTS.map(
      (_, at) => mean(own.map(({ fields }) => fields[at]!.length)) || 1,
    );
    const holders = new Map<string, Map<number, number>>();
    own.forEach(({ fields }, place) =>
      fields.forEach((words, at) => {
        const weight = OPEN_CODE_WEIGHTS[at]! / (0.25 + (0.75 * words.length) / averages[at]!);
        for (const word of words) {
          let places = holders.get(word);
          if (places === undefined) holders.set(word, (places = new Map()));
          places.set(place, (places.get(place) ?? 0) + weight);
        }
      }),
    );
    const known = [...holders.keys()];
    const longer = new Map<string, string[]>();
    const beginning = (word: string) => {
      if (word.length < 4) return [];
      let found = longer.get(word);
      if (found === undefined) {
        found = known.filter((other) => other !== word && other.startsWith(word));
        longer.set(word, found);
      }
      return found;
    };
    const ties = byName(own.map(({ path }) => path));
    return (text) => {
      const query = text.trim().replace(/^tools\./, "");
      const exact = own.findIndex(({ path }) => path === query);
      if (exact >= 0) return [exact];
      const scores = new Map<number, number>();
      for (const word of openCodeWords(query)) {
        const most = new Map<number, number>();
        for (const [other, factor] of [
          [word, 1] as const,
          ...beginning(word).map((one) => [one, 0.3] as const),
        ]) {
          const places = holders.get(other);
          if (places === undefined) continue;
          const rarity = Math.log(1 + (own.length - places.size + 0.5) / (places.size + 0.5));
          for (const [place, weight] of places) {
            const score = (factor * rarity * weight * 2.2) / (weight + 1.2);
            if (score > (most.get(place) ?? 0)) most.set(place, score);
          }
        }
        for (const [place, score] of most) scores.set(place, (scores.get(place) ?? 0) + score);
      }
      for (const [place, score] of scores) scores.set(place, score * (1 + own[place]!.brevity));
      return best(scores, ties);
    };
  },
};

const LIBRE_FILLERS = new Set(
  (
    "a all an and any are as at be but by can could do does every for from has have how i if in into " +
    "is it its let lets like me my need new now of on one or our please so some something that the " +
    "their them then there these this to tool tools up us use using want was we what when where " +
    "which who why will with would you your"
  ).split(" "),
);
const LIBRE_ENDS = ["ation", "ate", "ing", "ion", "ed", "or", "er", "e"];

const libreWords = (text: string) =>
  text
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .flatMap((part) => {
      const pieces = splitCase(part)
        .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      if (pieces.length < 2) return pieces;
      const words: string[] = [];
      let letters = "";
      for (const piece of pieces) {
        if (piece.length === 1) {
          letters += piece;
          continue;
        }
        words.push(letters + piece);
        letters = "";
      }
      if (letters && words.length > 0) words.push(words.pop()! + letters);
      return words.length > 0 ? words : [letters];
    });

function libreStem(word: string): string {
  let base = word;
  if (base.length > 3) {
    if (base.endsWith("ies")) base = `${base.slice(0, -3)}y`;
    else if (/(?:ch|sh|ss|x)es$/.test(base)) base = base.slice(0, -2);
    else if (/[^su]s$/.test(base)) base = base.slice(0, -1);
  }
  const end = LIBRE_ENDS.find((one) => base.endsWith(one) && base.length - one.length >= 3);
  return end === undefined ? base : base.slice(0, -end.length);
}

const LIBRE_VERBS = new Set(
  (
    "add check create delete edit execute fetch find get list look make open read remove retrieve " +
    "run save search see select set show update view write"
  )
    .split(" ")
    .map(libreStem),
);

const libreStems = (text: string) => new Set(libreWords(text).map(libreStem));

const IN_SERVER = 2;
const IN_NAME = 1;
const IN_DESCRIPTION = 0.7;

const libreTool = once(({ server, name, description }) => {
  const full = server ? `${name}_mcp_${server}` : name;
  const words = libreWords(`${full} ${full} ${description}`);
  const text = words.join(" ");
  const [base] = full.split("_mcp_", 1);
  const parts = [
    [libreStems(full.slice(base!.length)), IN_SERVER],
    [libreStems(base!), IN_NAME],
    [libreStems(description), IN_DESCRIPTION],
  ] as const;
  return {
    full: full.toLowerCase(),
    base: base!.toLowerCase(),
    ids: [base!, full].map((text) => libreWords(text.toLowerCase()).join("")),
    length: words.length,
    count: perWord((word) => text.split(word).length - 1),
    where: perWord((word) => {
      const stem = libreStem(word);
      const inside = (known: ReadonlySet<string>) =>
        known.has(stem) || (word.length >= 4 && [...known].some((one) => one.startsWith(word)));
      return parts.find(([known]) => inside(known))?.[1] ?? 0;
    }),
  };
});

const libreChat: Search = {
  name: "LibreChat",
  shows: 5,
  source: "@librechat/agents 4.2.41 dist/esm/tools/ToolSearch.mjs",
  over: (tools) => {
    const own = tools.map(libreTool);
    const average = mean(own.map(({ length }) => length)) || 1;
    const covered = (text: string) => {
      const words = libreWords(text);
      const telling = words.filter((word) => !LIBRE_FILLERS.has(word));
      const asked = new Map<string, string>();
      for (const word of telling.length > 0 ? telling : words) {
        const stem = libreStem(word);
        if (!asked.has(stem)) asked.set(stem, word);
      }
      const shares: number[] = own.map(() => 0);
      let total = 0;
      for (const [stem, word] of asked) {
        const found = own.map(({ where }) => where(word));
        const having = found.filter((share) => share > 0).length;
        let weight = Math.log(1 + (own.length - having + 0.5) / (having + 0.5));
        if (LIBRE_VERBS.has(stem) || found.includes(IN_SERVER)) weight *= 0.3;
        total += weight;
        found.forEach((share, at) => (shares[at]! += Math.min(1, share) * weight));
      }
      return shares.map((share) => (total > 0 ? share / total : 0));
    };
    return (text) => {
      const asked = libreWords(text);
      if (asked.length === 0) return [];
      const lower = text.toLowerCase().trim();
      const id = asked.join("");
      const scores: number[] = own.map(() => 0);
      for (const word of asked) {
        const counts = own.map(({ count }) => count(word));
        const having = counts.filter((count) => count > 0).length;
        const rarity = Math.log((own.length - having + 0.5) / (having + 0.5) + 1);
        counts.forEach((count, at) => {
          const norm = 1.5 * (0.25 + (0.75 * own[at]!.length) / average);
          scores[at]! += (rarity * count * 2.5) / (count + norm);
        });
      }
      const most = Math.max(1, ...scores);
      const found = own.flatMap(({ full, base, ids }, place) => {
        const priority =
          full === lower
            ? 4
            : base === lower
              ? 3
              : ids.includes(id)
                ? 2
                : ids[0]!.startsWith(id)
                  ? 1
                  : 0;
        const share = scores[place]! / most;
        const score = priority >= 2 ? 1 : priority === 1 ? Math.max(share, 0.95) : share;
        return score > 0 ? [{ place, priority, score }] : [];
      });
      found.sort((a, b) => b.priority - a.priority || b.score - a.score);
      const shares = covered(text);
      const sure = found.filter(({ place, priority }) => priority > 0 || shares[place]! >= 0.25);
      const weak = found.filter(({ place }) => shares[place]! >= 0.15).slice(0, 1);
      return (sure.length > 0 ? sure : weak).map(({ place }) => place);
    };
  },
};

const mastraWords = (text: string) =>
  text
    .toLowerCase()
    .split(/[\s\-_.,;:!?()[\]{}'"]+/)
    .filter((word) => word.length >= 2);

const mastraTool = once((tool) => {
  const name = joined("_")(tool);
  const words = splitCase(name).replace(/([A-Z]+)([A-Z](?!s(?![a-z]))[a-z])/g, "$1 $2");
  return {
    name: name.toLowerCase(),
    words: mastraWords([name, ...(words === name ? [] : [words]), tool.description].join(" ")),
  };
});

const mastra: Search = {
  name: "Mastra",
  shows: 5,
  source: "@mastra/core 1.91.0 dist/agent-17926e14.js",
  over: (tools) => {
    const own = tools.map(mastraTool);
    const score = bm25(
      own.map(({ words }) => words),
      1.5,
      0.75,
    );
    return (text) => {
      const asked = [...new Set(mastraWords(text))];
      const lower = text.toLowerCase();
      const exact = new Set(
        own.flatMap(({ name }, place) => {
          const at = lower.indexOf(name);
          if (at < 0) return [];
          const plain = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const alone = new RegExp(`(?:^|[^\\p{L}\\p{N}_-])${plain}(?=$|[^\\p{L}\\p{N}_-])`, "u");
          return alone.test(lower) ? [place] : [];
        }),
      );
      const scores = score(asked);
      const found = best(scores, () => 0).slice(0, exact.size > 0 ? own.length : 10);
      for (const place of exact) if (!found.includes(place)) found.push(place);
      return found
        .map((place) => {
          const { name } = own[place]!;
          const parts = asked.filter((word) => name !== word && name.includes(word)).length;
          const points = (scores.get(place) ?? 0) + (exact.has(place) ? 5 : 0) + 2 * parts;
          return { place, points };
        })
        .sort(
          (a, b) => Number(exact.has(b.place)) - Number(exact.has(a.place)) || b.points - a.points,
        )
        .map(({ place }) => place);
    };
  },
};

const STRANDS_STOP_WORDS = new Set(
  (
    "a an the is are was were be been being have has had do does did will would could should may " +
    "might shall can need dare ought used to of in for on with at by from as into through during " +
    "before after above below between out off over under again further then once and but or nor not " +
    "so yet both either neither each every all any few more most other some such no only own same " +
    "than too very just because about up its it he she they we you i me him her us them my your his " +
    "our their this that these those what which who whom when where why how if while although though " +
    "unless until since"
  ).split(" "),
);

const strandsWords = (text: string) =>
  text
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 1);
const singular = (word: string) =>
  word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;

const strandsTool = once(({ server, name, description }) => {
  const fields = [
    strandsWords(`${name} ${server}`),
    strandsWords(description || `Tool which performs ${name}`),
  ];
  return {
    name: name.toLowerCase(),
    length: 2 * fields[0]!.length + fields[1]!.length,
    count: perWord((word) => {
      const stem = singular(word);
      const [inName, inDescription] = fields.map(
        (words) =>
          words.filter(
            (own) => singular(own) === stem || (word.length >= 3 && own.startsWith(word)),
          ).length,
      );
      return 2 * inName! + inDescription!;
    }),
  };
});

const strands: Search = {
  name: "Strands Agents",
  shows: 5,
  source: "@strands-agents/sdk 1.30.0 dist/src/tools/search-tools.js",
  over: (tools) => {
    const own = tools.map(strandsTool);
    const average = mean(own.map(({ length }) => length)) || 1;
    return (text) => {
      const scores = new Map<number, number>();
      own.forEach(({ name }, place) => {
        if (name === text.toLowerCase()) scores.set(place, Infinity);
      });
      for (const word of new Set(strandsWords(text))) {
        if (STRANDS_STOP_WORDS.has(word)) continue;
        const counts = own.map(({ count }) => count(word));
        const holders = counts.filter((count) => count > 0).length;
        const rarity = Math.log((own.length - holders + 0.5) / (holders + 0.5) + 1);
        counts.forEach((count, place) => {
          if (count === 0) return;
          const norm = 1.2 * (0.25 + (0.75 * own[place]!.length) / average);
          const score = (rarity * count * 2.2) / (count + norm);
          scores.set(place, (scores.get(place) ?? 0) + score);
        });
      }
      return best(scores);
    };
  },
};

const langChainWords = (text: string) =>
  (text.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g) ?? []).map((word) => word.toLowerCase());
const langChainText = once((tool) => {
  const params = parameters(tool).map(([name]) => name);
  return langChainWords([tool.name, tool.description, tool.server, ...params].join(" "));
});

const langChain: Search = {
  name: "LangChain",
  shows: 5,
  source: "langchain 1.7.1 langchain/agents/middleware/tool_search.py",
  over: (tools) => {
    const score = bm25(tools.map(langChainText), 1.2, 0.75);
    const ties = byName(tools.map(({ name }) => name));
    return (text) => {
      const scores = new Map(score(new Set(langChainWords(text))));
      tools.forEach(({ name }, place) => {
        if (name === text.trim()) scores.set(place, Infinity);
      });
      return best(scores, ties);
    };
  },
};

const fastMcpWords = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]{2,}/gu) ?? [];
const fastMcpText = once((tool) => {
  const text = [
    joined("_")(tool),
    tool.description,
    ...parameters(tool).flatMap(([name, value]) => [name, textIn(value, "description")]),
  ].join(" ");
  // A name such as `sendEmail` stays as it is, and its words are added.
  const names = (text.match(/[\p{L}\p{N}]+/gu) ?? [])
    .map((name) => name.replace(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z]{2})/g, " "))
    .filter((words) => words.includes(" "));
  return fastMcpWords([text, ...names].join(" "));
});

const fastMcp: Search = {
  name: "FastMCP",
  shows: 5,
  source: "fastmcp 4.2.12 fastmcp/server/transforms/search/bm25.py",
  over: (tools) => {
    const score = bm25(tools.map(fastMcpText), 1.5, 0.75);
    return (text) => best(score(fastMcpWords(text)));
  },
};

const liveKitWords = (text: string) => {
  const lower = text.toLowerCase();
  return [
    ...(lower.match(/[\p{L}\p{N}]+/gu) ?? []),
    ...(lower.match(/[\p{L}\p{N}]+[+#]+/gu) ?? []),
  ];
};
const liveKitText = once((tool) => {
  const name = liveKitWords(tool.name);
  const description = liveKitWords(tool.description);
  const params = parameters(tool).flatMap(([param, value]) => [
    ...liveKitWords(param),
    ...liveKitWords(textIn(value, "description")),
  ]);
  return [...name, ...name, ...name, ...description, ...description, ...params];
});

const liveKit: Search = {
  name: "LiveKit Agents",
  shows: 5,
  source: "livekit-agents 1.9.7 livekit/agents/beta/toolsets/tool_search.py",
  over: (tools) => {
    const score = bm25(tools.map(liveKitText), 1.5, 0.75);
    return (text) => best(score(liveKitWords(text)));
  },
};

const HAYSTACK_WORD =
  /[\u1100-\u11ff\ua960-\ua97f\ud7b0-\ud7ff\u3130-\u318f\uac00-\ud7af\u3041-\u3096\u30a1-\u30fa\u30fc\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f\uffa0-\uffdc]|(?:(?![\u1100-\u11ff\ua960-\ua97f\ud7b0-\ud7ff\u3130-\u318f\uac00-\ud7af\u3041-\u3096\u30a1-\u30fa\u30fc\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f\uffa0-\uffdc])[\p{L}\p{N}_])(?:(?![\u1100-\u11ff\ua960-\ua97f\ud7b0-\ud7ff\u3130-\u318f\uac00-\ud7af\u3041-\u3096\u30a1-\u30fa\u30fc\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f\uffa0-\uffdc])[\p{L}\p{N}\p{M}_\u200c\u200d])*/gu;
const haystackWords = (text: string) =>
  text.toLowerCase().normalize("NFC").match(HAYSTACK_WORD) ?? [];
const haystackText = once(({ name, description }) =>
  haystackWords(`${name} ${name.replace(/_|(?<=[a-z0-9])(?=[A-Z])/g, " ")} ${description || " "}`),
);

const haystack: Search = {
  name: "Haystack",
  shows: 3,
  source: "haystack-ai 3.6.0 haystack/tools/searchable_toolset.py",
  over: (tools) => {
    const own = tools.map(haystackText);
    const counts = own.map(countsOf);
    const average = mean(own.map(({ length }) => length)) || 1;
    return (text) => {
      const scores = new Map<number, number>();
      for (const word of new Set(haystackWords(text))) {
        const having = counts.filter((words) => words.has(word)).length;
        if (having === 0) continue;
        const rarity = Math.log((own.length + 1) / (having + 0.5));
        counts.forEach((words, place) => {
          const count = words.get(word);
          if (count === undefined) return;
          const share = count / (0.25 + (0.75 * own[place]!.length) / average) + 0.5;
          scores.set(place, (scores.get(place) ?? 0) + (rarity * 2.5 * share) / (1.5 + share));
        });
      }
      return best(scores);
    };
  },
};

const ZERO_STOP_WORDS = new Set(
  (
    "a an and are as at be been but by can could did do does for from had has have how i if in into " +
    "is it its me my of on or our per should so some such than that the their them then there these " +
    "they this those through to was we were what when where which who will with would you your"
  ).split(" "),
);
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/;
const CJK_RUNS = new RegExp(`${CJK.source}+`, "g");

const zeroWords = (text: string) =>
  text
    .replace(/(?<=[\p{Ll}0-9])(?=\p{Lu})/gu, " ")
    .replace(CJK_RUNS, " $& ")
    .split(/[^\p{Alphabetic}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => word.toLowerCase());

function zeroTerms(text: string): string[] {
  const words = zeroWords(text);
  const telling = words.flatMap((word) => {
    if (!CJK.test(word)) return ZERO_STOP_WORDS.has(word) ? [] : [word];
    const letters = [...word];
    return letters.slice(1).map((letter, at) => letters[at]! + letter);
  });
  return [...new Set(telling.length > 0 ? telling : words)];
}

const zeroClaw: Search = {
  name: "zeroclaw",
  shows: 5,
  source: "zeroclaw-labs/zeroclaw@501339c crates/zeroclaw-tools/src/mcp_deferred.rs",
  over: counted(
    (tool) => {
      const letters = [...(tool.description.trim() || "MCP tool")];
      const description =
        letters.length > 1024 ? `${letters.slice(0, 1024).join("")}...` : letters.join("");
      const params = parameters(tool)
        .map(([name]) => name)
        .join(" ");
      const texts = [joined("__")(tool), params, description];
      return {
        texts: texts.map((text) => text.toLowerCase()),
        words: texts.map((text) => new Set(zeroWords(text))),
      };
    },
    zeroTerms,
    ({ texts, words }, term) => {
      const whole = words.findIndex((own) => own.has(term));
      if (whole >= 0) return 4 - whole;
      if (/^[\x00-\x7f]{1,2}$/.test(term)) return 0;
      const begins = words.findIndex((own) => [...own].some((word) => word.startsWith(term)));
      if (begins >= 0) return begins === 2 ? 1 : 2;
      return texts.some((text) => text.includes(term)) ? 1 : 0;
    },
    joined("__"),
  ),
};

const nanobotWords = (text: string): string[] =>
  text.split(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+)/u).flatMap((part, at) => {
    const letters = [...part];
    if (at % 2 === 1 && letters.length > 1) {
      return letters.slice(1).map((letter, at) => letters[at]! + letter);
    }
    const words =
      part
        .replace(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/g, " ")
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu) ?? [];
    return [...words, ...words.slice(1).map((word, at) => `${words[at]} ${word}`)];
  });

const nanobotName = ({ server, name }: Definition) => {
  const full = `mcp_${server || "tools"}_${name}`.replace(/[^a-zA-Z0-9-]+/g, "_");
  if (full.length <= 64) return full;
  return `${full.slice(0, 55)}_${createHash("sha1").update(full).digest("hex").slice(0, 8)}`;
};

/** Where a part of a schema can be null, nanobot puts the other part in the place of both. */
function besideNull(schema: Schema): Schema {
  for (const key of ["oneOf", "anyOf"]) {
    const options = schema[key];
    if (!Array.isArray(options) || !options.every(isObject)) continue;
    const others = options.filter(({ type }) => type !== "null");
    if (others.length === 1 && options.length > 1) {
      return { ...schema, [key]: undefined, ...others[0] };
    }
  }
  return schema;
}

/** The descriptions in a schema and the names of its parameters. */
function nanobotTexts(schema: unknown, whole = true): string[] {
  if (Array.isArray(schema)) return schema.flatMap((one) => nanobotTexts(one, false));
  if (!isObject(schema)) return [];
  const own = whole ? besideNull(schema) : schema;
  const named = ["properties", "$defs", "definitions"].flatMap((key) => {
    const parts = own[key];
    if (!isObject(parts)) return [];
    const texts = Object.values(parts).flatMap((one) =>
      nanobotTexts(one, whole && key !== "definitions"),
    );
    return key === "properties" ? [...Object.keys(parts), ...texts] : texts;
  });
  const forms = ["prefixItems", "oneOf", "anyOf", "allOf", "additionalProperties"];
  const others = [...forms, "if", "then", "else"].flatMap((key) => nanobotTexts(own[key], false));
  return [textIn(own, "description"), ...named, ...nanobotTexts(own.items, whole), ...others];
}

const nanobotTool = once((tool) => {
  const { server, schema, description } = tool;
  const name = nanobotName(tool);
  const own = nanobotWords(name.slice("mcp_".length));
  // It copies what a reference outside of `$defs` names, so the texts there count once more.
  const copied = new Set<string>();
  JSON.stringify(schema, (key, value) => {
    if (key === "$ref" && typeof value === "string" && !value.startsWith("#/$defs/")) {
      copied.add(value);
    }
    return value;
  });
  const schemas = [schema, ...[...copied].map((reference) => referred(reference, schema))];
  const params = schemas.flatMap((one) => nanobotTexts(one));
  const texts = [server || "tools", description || tool.name, ...params];
  return { name, words: [...own, ...own, ...texts.flatMap(nanobotWords)] };
});

const nanobot: Search = {
  name: "nanobot",
  shows: 5,
  source: "HKUDS/nanobot@8fc6c57 nanobot/agent/tools/tool_search_index.py",
  over: (tools) => {
    const own = tools.map(nanobotTool);
    const score = bm25(
      own.map(({ words }) => words),
      1.2,
      0.75,
    );
    const ties = byName(own.map(({ name }) => name));
    return (text) => {
      const exact = own.findIndex(({ name }) => name === text.trim());
      return exact >= 0 ? [exact] : best(score(new Set(nanobotWords(text).sort())), ties);
    };
  },
};

const QWEN_STOP_WORDS = new Set(
  (
    "a an and are at be can could did do does for from how i in is it me my of on or please should " +
    "that the these this those to was were what which with would you"
  ).split(" "),
);
const QWEN_ENDINGS = ["cancel", "clear", "delete", "remove", "stop"];

const qwenTool = once((tool) => ({
  name: mcpName(tool).toLowerCase(),
  description: tool.description.toLowerCase(),
}));

const qwenCode: Search = {
  name: "Qwen Code",
  shows: 5,
  source: "QwenLM/qwen-code@abeddfb packages/core/src/tools/tool-search.ts",
  over: (tools) => {
    const own = tools.map(qwenTool);
    const same = (word: string) => (QWEN_ENDINGS.includes(word) ? QWEN_ENDINGS : [word]);
    return (text) => {
      const asked = text
        .toLowerCase()
        .split(/\s+/)
        .flatMap((raw) => {
          const needed = raw.startsWith("+");
          const word = raw
            .replace(/^\+/, "")
            .replace(/^[^\p{L}\p{N}_.+#-]+|[^\p{L}\p{N}_.+#-]+$/gu, "");
          return word.length < 2 || QWEN_STOP_WORDS.has(word) ? [] : [{ word, needed }];
        });
      const scores = new Map<number, number>();
      own.forEach(({ name, description }, place) => {
        let score = 0;
        for (const { word, needed } of asked) {
          const variants = same(word);
          const within = variants.some((one) => name.includes(one));
          if (needed && !within) return;
          const ends = variants.some(
            (one) => name === one || name.endsWith(`_${one}`) || name.endsWith(`.${one}`),
          );
          score += ends ? 12 : within ? 6 : 0;
          if (variants.some((one) => description.includes(one))) score += 2;
          if (variants.some((one) => one !== word && name.includes(one))) score += 6;
        }
        scores.set(place, score);
      });
      return best(scores, (a, b) => own[a]!.name.localeCompare(own[b]!.name));
    };
  },
};

const aiSdkWords = (text: string) =>
  text
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

const aiSdk: Search = {
  name: "AI SDK",
  shows: 5,
  source: "ai 7.1.20 dist/core-5e1972c3.js",
  over: counted(
    ({ name, description }) => [new Set(aiSdkWords(name)), new Set(aiSdkWords(description))],
    (text) => [...new Set(aiSdkWords(text))],
    ([name, description], word) => (name!.has(word) ? 2 : 0) + (description!.has(word) ? 1 : 0),
  ),
};

const TAN_STACK_STOP_WORDS = new Set(
  "a an the to for of and or in on with tool tools function functions".split(" "),
);
const tanStackWords = (text: string) =>
  new Set(
    splitCase(text)
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word !== "" && !TAN_STACK_STOP_WORDS.has(word))
      .map((word) =>
        word
          .replace(/(?<=..(?:ch|sh|s|x|z))es?$/, "")
          .replace(/(?<=..)(?<!s|^new|^io)s$/, "")
          .replace(/(?<=..)(ie|y)$/, "i"),
      ),
  );
const tanStackTool = once(({ name, description }) => ({
  name: tanStackWords(name),
  all: tanStackWords(`${name} ${description}`),
}));

const tanStack: Search = {
  name: "TanStack AI",
  shows: 10,
  source: "@tanstack/ai 1.17.0 dist/esm/activities/chat/tools/lazy-tools.js",
  over: (tools) => {
    const own = tools.map(tanStackTool);
    const average = mean(own.map(({ all }) => all.size));
    return (text) => {
      const scores = new Map<number, number>();
      for (const word of tanStackWords(text)) {
        const having = own.flatMap(({ all }, place) => (all.has(word) ? [place] : []));
        const rarity = Math.log(1 + (own.length - having.length + 0.5) / (having.length + 0.5));
        for (const place of having) {
          const { name, all } = own[place]!;
          const weight = name.has(word) ? 3 : 1;
          const length = 0.25 + (0.75 * all.size) / average;
          const score = (rarity * weight) / (weight + 1.2 * length);
          scores.set(place, (scores.get(place) ?? 0) + score);
        }
      }
      return best(scores);
    };
  },
};

const PYDANTIC_WORD = /[a-zÀ-ÖØ-öø-ʯḀ-ỿ0-9]+|(?:(?![a-zÀ-ÖØ-öø-ʯḀ-ỿ0-9])[\p{L}\p{N}])+/gu;
const pydanticWords = (text: string) => new Set(text.toLowerCase().match(PYDANTIC_WORD) ?? []);

const pydanticAi: Search = {
  name: "Pydantic AI",
  shows: 10,
  source: "pydantic-ai 2.84.0 pydantic_ai/toolsets/_tool_search.py",
  over: counted(
    ({ name, description }) => pydanticWords(`${name} ${description}`),
    (text) => [...pydanticWords(text)],
    (words, word) => (words.has(word) ? 1 : 0),
  ),
};

const ADAPTER_WEIGHTS = [12, 10, 8, 5];
const adapterText = (text: string) =>
  splitCase(text)
    .replace(/[_./:-]+/g, " ")
    .toLowerCase();

function adapterWords(text: string): string[] {
  const runs = adapterText(text).match(/[a-z0-9]+|(?:(?![a-z0-9])[\p{L}\p{N}\p{M}])+/gu) ?? [];
  const words = runs.flatMap((run) => {
    const letters = [...run];
    if (/^[a-z0-9]+$/.test(run) || letters.length === 1 || letters.length > 65) return [run];
    return letters.slice(1).map((letter, at) => letters[at]! + letter);
  });
  return [...new Set(words)];
}

const adapterTool = once((tool) => {
  const texts = [joined("_")(tool), tool.name, tool.server, tool.description];
  const fields = texts.map((text, at) => ({
    text: adapterText(text),
    words: adapterWords(text),
    weight: ADAPTER_WEIGHTS[at]!,
  }));
  return {
    name: joined("_")(tool),
    fields,
    worth: perWord((word) =>
      fields.reduce((sum, { text, words, weight }) => {
        if (words.includes(word)) return sum + 4 * weight;
        if (words.some((own) => related(own, word))) return sum + 2 * weight;
        return text.includes(word) ? sum + weight : sum;
      }, 0),
    ),
  };
});

const ascii = (word: string) => /^[a-z0-9]+$/.test(word);
const related = (own: string, asked: string) =>
  ascii(own) &&
  ascii(asked) &&
  (own.startsWith(asked) || (own.length >= 4 && asked.startsWith(own)));

const piAdapter: Search = {
  name: "MCP adapter for Pi",
  shows: 12,
  source: "pi-mcp-adapter 7.0.1 search-ranking.ts",
  over: (tools) => {
    const own = tools.map(adapterTool);
    return (text) => {
      const query = adapterText(text).trim();
      const asked = adapterWords(text);
      if (asked.length === 0) return [];
      const scores = new Map<number, number>();
      own.forEach(({ fields, worth }, place) => {
        const words = asked.map(worth);
        const phrases = fields.map(({ text, weight }) => {
          if (text === query) return 14 * weight;
          return text.startsWith(query) ? 9 * weight : text.includes(query) ? 6 * weight : 0;
        });
        const coverage = words.filter((points) => points > 0).length / asked.length;
        const phrase = phrases.some((points) => points > 0);
        if (!phrase && (asked.length <= 2 ? coverage !== 1 : coverage < 0.6)) return;
        let score = [...words, ...phrases].reduce((sum, points) => sum + points, 0);
        score += coverage === 1 ? 25 : Math.round(coverage * 10);
        if (fields[0]!.words.includes(asked[0]!)) score += 8;
        if (fields.some((field) => field.text === query)) score += 20;
        scores.set(place, score);
      });
      return best(scores, (a, b) => own[a]!.name.localeCompare(own[b]!.name));
    };
  },
};

/** The searches of open agents and frameworks that match words, agents first. */
export const SEARCHES: readonly Search[] = [
  codex,
  openCode,
  pi,
  piAdapter,
  qwenCode,
  zeroClaw,
  nanobot,
  libreChat,
  ratel,
  langChain,
  pydanticAi,
  fastMcp,
  liveKit,
  haystack,
  aiSdk,
  mastra,
  strands,
  tanStack,
];
