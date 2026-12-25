import { compact, isStopWord, root, singular, split, stem } from "./text.js";
import { resultFields, type Param, type ResultField, type Tool } from "./tool.js";

/** A tool that supplies what another tool needs. */
export interface Supplier {
  /** The name of the tool. */
  readonly name: string;
  /** The server of the tool, or an empty string. */
  readonly server: string;
  /** The parameter that it supplies. */
  readonly param: string;
  /** The name of the tool that needs this parameter. It is on the same server. */
  readonly neededBy: string;
}

const set = (words: string): ReadonlySet<string> => new Set(words.trim().split(/\s+/));

/** Words that end the name of an id. */
const IDS = set(`arn cid eid fid gid guid handle hash id identifier ids iid jid mid nid oid pid rid
  sha sid slug tid uid urn uuid vid`);
/** Words that end the name of something that points at a thing, though not always. */
const LABELS = set("code key name no num number ref title uri version");
const FIND = set("browse discover find finder lookup match search searcher");
const READ = set("describe enumerate fetch get getter list load read resolve retrieve show view");
/** Verbs of tools that do something else than find or read. */
const ACT = set(`add analyze append apply approve archive assign attach authenticate ban begin block
  book build buy calculate cancel change check clear close compare complete compute connect convert
  copy count create delete demote detach disable dismiss download duplicate edit enable erase
  exchange execute export extract follow force fork forward generate grant hide import insert
  install invite invoke join launch leave link lock login logout make manage mark merge modify move
  mute open patch pin place play post prepare promote protect publish purchase push put query
  register reject remove rename render reply rerun retry return revoke rotate run save schedule
  sell send set share star start stop submit subscribe summarize test toggle transfer translate
  trigger unarchive unassign unban unblock unfollow unhide unlink unlock unmute unpin unprotect
  unstar unsubscribe update upgrade upload validate verify wait watch write`);
/** Verbs that are often nouns, as in `search_posts` and `post_search`. */
const ALSO_NOUNS = set(`block book build check count force fork leave link merge pin place play post
  put query return run schedule star test wait watch`);
const MAKE = set("create generate import insert make register");
/** Verbs of tools that begin something. */
const BEGIN = set("begin connect execute launch open run start submit");
/** Things that exist only after a tool began them. */
const HANDLES = set("connection execution query sandbox session");
const FILLERS = set("a all an and me my of or the to");
const PREPOSITIONS = set("at by for from in of on to using via with");
/** Words before the thing that a parameter is about, as in `source_sheet`. */
const ROLES = set("base current default destination from head parent source target to");
/** Endings that do not change what a tool is about, as in `get_order_details`. */
const VIEWS = set("data detail detailed history info information name overview summary");
/** Parameters that a user fills in, not another tool. */
const VALUES = set(`after answer before body command comment content count cursor data date
  description expression filter format input keyword language limit message name note offset output
  page path pattern prompt q query question reason script since size sort status subject term text
  time title type until url value`);
/** Parameters of tools that turn a text into the thing it names. */
const TEXTS =
  set(`address email filter keyword name pattern phrase q query question search term text
  title username`);
/** Fields of a result that hold other things. */
const WRAPPERS = set(`content data detail edge entry hit info item list match node object output
  record response result row value`);
/** Parameters of tools that do several things, chosen by name. */
const MODES = set("action method operation");
const SESSION = "session";
/** Some names end in this word, as `search_files_tool` does. */
const TOOL = "tool";

// The limits below are larger than anything in 20,000 real tools. They keep a server with odd
// definitions from taking the time of others.

/** How many words of a name are read, and how many tokens of a description. */
const LEAD = 40;
/** How much of a text is searched for these words, in characters. */
const MOST_CHARS = 1000;
/** How many parameters of a tool are read, in the order of their names. */
const MOST_PARAMS = 100;
/** How many names of other tools in one description are followed. */
const MOST_NAMED = 100;
/** How many things are kept that a result holds. */
const MOST_THINGS = 1000;
/**
 * How many tools are looked at in one call, counting each as often as it is looked at. This
 * ends the work on odd definitions, such as a hundred ids that a thousand tools give.
 */
const MOST_LOOKS = 100_000;
/** A server with more tools than this that search all of it has no search of its own. */
const MOST_SEARCHES = 10;

/** Short forms, other words for the same thing, and plurals that `singular` gets wrong. */
const WRITTEN_OUT = new Map([
  ["alia", "alias"],
  ["aliase", "alias"],
  ["app", "application"],
  ["assignee", "user"],
  ["cach", "cache"],
  ["config", "configuration"],
  ["db", "database"],
  ["dir", "directory"],
  ["doc", "document"],
  ["env", "environment"],
  ["guild", "server"],
  ["hook", "webhook"],
  ["img", "image"],
  ["member", "user"],
  ["msg", "message"],
  ["org", "organization"],
  ["organisation", "organization"],
  ["participant", "user"],
  ["people", "person"],
  ["repo", "repository"],
  ["statuse", "status"],
  ["uris", "uri"],
]);

const isVerb = (word: string) => FIND.has(word) || READ.has(word) || ACT.has(word);
const isNoun = (word: string) => !IDS.has(word) && !FILLERS.has(word) && !PREPOSITIONS.has(word);
const isContent = (word: string) => !IDS.has(word) && !LABELS.has(word) && !FILLERS.has(word);
const isLister = (verb: string) => verb === "list" || verb === "enumerate";

/** The word in the form used for comparing: singular and written out. */
function plain(word: string): string {
  const one = singular(word);
  return WRITTEN_OUT.get(one) ?? one;
}

const isPlural = (word: string) => singular(word) !== word && plain(word) !== word;

/** The words of a text as they stand. The end of `userIDs` is one word. */
function spelled(text: string): string[] {
  const isLong = text.length > MOST_CHARS;
  const start = isLong ? [...text.slice(0, 2 * MOST_CHARS)].slice(0, MOST_CHARS).join("") : text;
  const words: string[] = [];
  for (const { text: word, compound } of split(start)) {
    if (compound) continue;
    if (word === "ds" && words.at(-1) === "i") words[words.length - 1] = "ids";
    else words.push(word);
  }
  return words;
}

const spelledName = (name: string) => spelled(name).slice(0, LEAD);

/** The words of a name in the form used for comparing. */
const wordsOf = (name: string) => spelledName(name).map(plain);

/** The first words of a description. */
const leadOf = (text: string) => spelled(text.trim().split(/\s+/, LEAD).join(" ")).map(plain);

/** The things that a part of a tool name speaks of, such as "pull request". */
interface Phrase {
  readonly words: readonly string[];
  /** The words without endings such as "details". */
  readonly core: readonly string[];
  /** The ends of both, each written as one word. */
  readonly ends: ReadonlySet<string>;
  /** Whether the tool gives many of these things. */
  readonly many: boolean;
}

/** What a phrase is about: "comment" in "issue comment". */
const headOf = ({ core }: Phrase) => core.at(-1)!;

const endsOf = (words: readonly string[]) => words.map((_, at) => words.slice(at).join(""));

/** How sure it is that a parameter comes from another tool. */
const NOUN = 0;
/** The name or number of something, such as `issue_number`. */
const LABEL = 1;
const ID = 2;

/** A parameter that another tool may supply. */
interface Need {
  readonly param: string;
  readonly strength: number;
  /** What it points at, best guess first. */
  readonly things: readonly string[];
  /** The words of the thing as one word, or an empty string when there is only one. */
  readonly joined: string;
  /** Names in its description that may be tools, compacted. */
  readonly named: readonly string[];
  /** The words that follow the thing in the tool name or in the description. */
  readonly follow: readonly string[];
  readonly words: readonly string[];
}

/** A parameter that a call must give, with the words of its name. */
interface Asked {
  readonly param: Param;
  readonly raw: readonly string[];
  readonly words: readonly string[];
}

/** What a tool gives and needs, read from its name and its schemas. */
class Role {
  readonly tool: Tool;
  readonly kind: "find" | "read" | "other";
  readonly words: readonly string[];
  /** The place of the verb in the name, or -1. */
  readonly verbAt: number;
  readonly verb: string;
  readonly phrases: readonly Phrase[];
  readonly nouns: readonly string[];
  /** Things whose ids its result holds. */
  readonly holds: ReadonlySet<string>;
  /** The parameters that a call must give, each as one word. */
  readonly takes: ReadonlySet<string>;
  /** Whether a call must give a text. */
  readonly asks: boolean;
  readonly needs: readonly Need[];

  constructor(tool: Tool) {
    const raw = spelledName(tool.name);
    const words = raw.map(plain);
    const verbAt = verbOf(words);
    const verb = words[verbAt] ?? "";
    const params = tool.params.filter(({ nested }) => !nested);
    const hasModes = !verb && params.some(({ name }) => MODES.has(name.toLowerCase()));
    const does = verb || firstWord(tool.description);
    const acts = ACT.has(verb) || alsoActs(words);
    const reads = READ.has(does) || (!verb && does === "return") || hasModes;
    const kind = acts ? "other" : FIND.has(does) ? "find" : reads ? "read" : "other";
    const start = isAfterMethod(words) ? 2 : 0;
    const places = words.map((_, at) => at).filter((at) => at >= start && at !== verbAt);
    const lists = kind === "find" || isLister(does) || words.includes("all") || hasModes;
    this.tool = tool;
    this.kind = kind;
    this.words = words;
    this.verbAt = verbAt;
    this.verb = verb;
    this.nouns = places.map((at) => words[at]!).filter(isNoun);
    const things = new Set(kind === "other" ? [] : resultFields(tool.result).flatMap(held));
    this.holds = new Set([...things].slice(0, MOST_THINGS));
    this.phrases = phrasesOf(words, places).map((places) => {
      const isView = (at: number) => VIEWS.has(words[at]!) || raw[at] === TOOL;
      let length = places.length;
      while (length > 1 && isView(places[length - 1]!)) length--;
      const phrase = places.map((at) => words[at]!);
      const core = phrase.slice(0, length);
      const isMany = lists || isPlural(raw[places[length - 1]!]!);
      const ends = new Set([...endsOf(core), ...endsOf(phrase)]);
      return { words: phrase, core, ends, many: kind !== "other" && isMany };
    });

    const anyRequired = params.some(({ required }) => required);
    const asked = params
      .filter(({ required }) => required === anyRequired)
      .sort((a, b) => (a.name < b.name ? -1 : 1))
      .slice(0, MOST_PARAMS)
      .map((param): Asked => {
        const raw = spelledName(param.name);
        return { param, raw, words: raw.map(plain) };
      });
    this.asks = anyRequired && asked.some(({ words }) => TEXTS.has(words.at(-1) ?? ""));
    const saying = asked.filter(({ words }) => words.some((word) => !IDS.has(word)));
    const takes = anyRequired || !this.givesMany ? saying : [];
    this.takes = new Set(takes.map(({ words }) => words.join("")));
    const needs = anyRequired || !(kind === "find" || isLister(verb));
    this.needs = needs ? this.#needed(asked, anyRequired) : [];
  }

  get givesMany(): boolean {
    return this.phrases.some(({ many }) => many);
  }

  /** The words under which the tool is looked up as a supplier. */
  get things(): ReadonlySet<string> {
    const things = new Set(this.holds);
    if (this.begins(SESSION)) things.add(SESSION);
    for (const phrase of this.phrases) {
      const head = headOf(phrase);
      if (this.kind !== "other") for (const word of phrase.core) things.add(word);
      if (this.kind !== "other") for (const end of phrase.ends) things.add(end);
      if (this.kind === "other" && this.begins(head)) things.add(head);
    }
    return things;
  }

  isAbout(thing: string): boolean {
    return this.phrases.some((phrase) => headOf(phrase) === thing);
  }

  /** Whether the tool begins such a thing, as `start_query` and `login` do. */
  begins(thing: string): boolean {
    const begins = BEGIN.has(this.verb) || MAKE.has(this.verb);
    const logsIn = this.verb === "login" || this.verb === "authenticate";
    return (logsIn && thing === SESSION) || (begins && HANDLES.has(thing) && this.isAbout(thing));
  }

  /** The parameters that a call must give. Where none is required, these are its ids. */
  #needed(asked: readonly Asked[], anyRequired: boolean): Need[] {
    const all = this.phrases.flatMap(({ core }) => core.toReversed());
    const listed = this.phrases.filter(({ many }) => many).map(headOf);
    const others = all.filter((word) => !listed.includes(word));
    const own = others.length > 0 ? others : all;
    return asked
      .flatMap((one) => this.#need(one, own) ?? [])
      .filter(({ things }) => anyRequired || !listed.includes(things[0] ?? ""));
  }

  #need({ param, raw, words }: Asked, own: readonly string[]): Need | undefined {
    const last = words.at(-1);
    if (last === undefined) return undefined;
    const alone = words.length === 1;
    const phrase = words.filter(isNoun);
    const thing = phrase.findLast((word) => !LABELS.has(word));
    while (phrase.length > 1 && ROLES.has(phrase[0]!)) phrase.shift();

    let strength = NOUN;
    let things: readonly string[] = [];
    if (IDS.has(last) || (alone && last === "uri") || (words.length === 2 && IDS.has(words[0]!))) {
      strength = ID;
      const label = phrase.slice(-1).filter((word) => LABELS.has(word));
      things = label.concat(thing ?? (alone && last === "pid" ? "process" : own));
    } else if (!param.required || param.fixed || words[0] === "new") {
      return undefined;
    } else if (!alone && LABELS.has(last)) {
      strength = LABEL;
      if (thing && !VALUES.has(thing)) things = [thing];
    } else if (phrase.length === 1 && !VALUES.has(last) && !WRITTEN_OUT.has(raw.at(-1)!)) {
      things = phrase;
    }
    const about = things.length > 0 ? leadOf(param.description) : [];
    things = things
      .filter((word) => about.includes(word))
      .concat(things.filter((word) => !about.includes(word)));
    if (things.length > 0 && this.#makes(things[0]!, strength)) {
      things = [];
      strength = NOUN;
    }

    const named = namesIn(param.description);
    const joined = phrase.length > 1 ? phrase.join("") : "";
    if (things.length === 0 && named.length === 0 && !joined && strength !== ID) return undefined;
    const follow = [this.nouns, about].flatMap((words) =>
      words.filter((_, at) => at > 0 && words[at - 1] === things[0]),
    );
    return { param: param.name, strength, things, joined, named, follow, words };
  }

  /** Whether a call of this tool brings the thing into being, so that no other tool has it. */
  #makes(thing: string, strength: number): boolean {
    const makes = MAKE.has(this.verb) || (this.verb === "add" && strength === NOUN);
    return makes && this.phrases.some(({ words }) => words.at(-1) === thing);
  }
}

/** Why a tool is taken for a supplier, strongest first. */
const EVIDENCE = [
  /** It finds or lists the thing. */
  "lists",
  /** Its result holds the id. */
  "holds",
  /** It gets one such thing. */
  "gets",
  /** It is the search of the server. */
  "searches",
  /** It begins the thing, such as a session. */
  "begins",
] as const;

/** What one tool asks of the others. */
interface Question {
  readonly asker: Role;
  readonly need: Need;
  readonly thing: string;
  readonly evidence: (typeof EVIDENCE)[number];
}

/** How many looks at a tool are left. */
interface Work {
  looks: number;
}

/** The tools of one server, as suppliers of each other. */
export class Supply {
  readonly roles: ReadonlyMap<string, Role>;
  readonly #server: string;
  /** The tools that speak of a thing. */
  readonly #things = new Map<string, Role[]>();
  /** The tools by their names, compacted. */
  readonly #names = new Map<string, Role[]>();
  /** How many names start with a word before the verb, as `jira_get_issue` does. */
  readonly #starts = new Map<string, number>();
  /** The tools that search the whole server, with the stems of what they say about it. */
  readonly #searches: ReadonlyMap<Role, ReadonlySet<string>>;

  constructor(server: string, tools: readonly Tool[]) {
    const roles = tools.map((tool) => new Role(tool));
    this.#server = server;
    this.roles = new Map(roles.map((role) => [role.tool.name, role]));
    for (const role of roles) {
      push(this.#names, compact(role.tool.name), role);
      for (const thing of role.things) push(this.#things, thing, role);
      const [first = ""] = role.words;
      if (role.verbAt === 1 && role.words.length > 2 && !isVerb(first)) {
        this.#starts.set(first, (this.#starts.get(first) ?? 0) + 1);
      }
    }
    const own = wordsOf(server);
    const isKnown = (word: string) => own.includes(word) || word === TOOL || this.#isPrefix(word);
    const searches = roles.filter(({ kind, nouns }) => kind === "find" && nouns.every(isKnown));
    const hasSearch = server !== "" && searches.length <= MOST_SEARCHES;
    this.#searches = new Map(
      hasSearch ? searches.map((role) => [role, stemsOf(role.tool.description)]) : [],
    );
  }

  /** The best supplier of a need, or none when one of the tools at hand supplies it already. */
  supplier(
    asker: Role,
    need: Need,
    have: ReadonlySet<Role>,
    allowed: (tool: Tool) => boolean,
    work: Work,
  ): Role | undefined {
    const look = (roles: number) => (work.looks = Math.max(work.looks - roles, 0));
    const isOpen = (role: Role) => role !== asker && allowed(role.tool);
    const first = (roles: readonly Role[]) =>
      roles.some((role) => have.has(role)) ? undefined : roles[0];

    const named = need.named.flatMap((name) => {
      const roles = this.#names.get(name);
      if (!roles) return [];
      look(roles.length);
      return roles.filter((role) => !ACT.has(role.verb) && isOpen(role)).sort(byName)[0] ?? [];
    });
    if (named.length > 0) return first(named);

    for (const evidence of need.strength === ID ? EVIDENCE : EVIDENCE.slice(0, 1)) {
      const things = need.things.length > 0 ? need.things : [""];
      for (const thing of evidence === "searches" ? things.slice(0, 1) : things) {
        if (work.looks === 0) return undefined;
        const question = { asker, need, thing, evidence };
        const candidates = new Set([
          ...(this.#things.get(thing) ?? []),
          ...((evidence === "lists" && this.#things.get(need.joined)) || []),
          ...this.#searches.keys(),
        ]);
        look(candidates.size);
        const found = [...candidates]
          .filter(isOpen)
          .map((role) => ({ role, score: this.#score(question, role) }))
          .filter(({ score }) => score !== undefined)
          .sort((a, b) => b.score! - a.score! || byName(a.role, b.role));
        if (found.length > 0) return first(found.map(({ role }) => role));
      }
    }
    return undefined;
  }

  /** How well a tool answers, or nothing when it does not. */
  #score(question: Question, role: Role): number | undefined {
    const { asker, need, thing, evidence } = question;
    const needsIt = ({ strength, things: [first = ""] }: Need) =>
      strength === ID && first !== "" && (first === thing || first === need.joined);
    if (!this.#fits(question, role)) return undefined;
    if (role.takes.has(need.words.join("")) || role.needs.some(needsIt)) return undefined;

    const [here, there] = [this.#prefix(asker), this.#prefix(role)];
    const shares = here !== "" && here === there;
    const differs = !shares && here !== "" && there !== "";
    if ((differs && !this.#server) || this.#isOfAnother(question, role)) return undefined;

    const mine = new Set([...this.#nouns(asker), ...need.words]);
    const theirs = new Set(this.#nouns(role).filter((word) => word !== thing));
    const cores = new Set(role.phrases.flatMap(({ core }) => core));
    const near = [...theirs].filter((word) => mine.has(word)).length;
    const far = [...theirs].filter((word) => !mine.has(word) && cores.has(word)).length;
    return (
      near -
      (evidence === "holds" ? 0 : far) +
      (this.#searches.has(role) || role.isAbout(thing) ? 2 : 0) +
      Number(shares) -
      Number(differs) +
      Number(role.asks) +
      Number(role.givesMany)
    );
  }

  #fits({ need, thing, evidence }: Question, role: Role): boolean {
    const said = this.#searches.get(role);
    switch (evidence) {
      case "lists":
        return (
          role.phrases.some((phrase) => gives(phrase, thing, need.follow)) ||
          (role.kind !== "other" &&
            need.joined !== "" &&
            role.phrases.some(({ ends }) => ends.has(need.joined))) ||
          (need.strength > NOUN && said !== undefined && said.has(stem(thing)))
        );
      case "holds":
        return role.holds.has(thing);
      case "gets":
        return role.kind === "read" && role.isAbout(thing);
      case "searches":
        return said !== undefined;
      case "begins":
        return role.begins(thing);
    }
  }

  /**
   * Whether both names speak of the thing, but of another owner: the comments of a discussion
   * do not help to update the comment of an issue.
   */
  #isOfAnother({ asker, thing }: Question, role: Role): boolean {
    const [mine, theirs] = [this.#owner(asker, thing), this.#owner(role, thing)];
    if (!mine || !theirs || mine === theirs) return false;
    return role.needs.some(({ things }) => things[0] === theirs);
  }

  /** The noun right before a thing: "issue" for the comment in `update_issue_comment`. */
  #owner(role: Role, thing: string): string {
    const at = role.words.indexOf(thing) - 1;
    const word = role.words[at];
    if (word === undefined || at === role.verbAt || word === this.#prefix(role)) return "";
    const isLink = FILLERS.has(word) || PREPOSITIONS.has(word);
    return isLink || (isVerb(word) && !ALSO_NOUNS.has(word)) ? "" : word;
  }

  #nouns(role: Role): readonly string[] {
    return role.nouns[0] === this.#prefix(role) ? role.nouns.slice(1) : role.nouns;
  }

  /** The start of a name that other tools of the server share, or an empty string. */
  #prefix({ words: [first = ""] }: Role): string {
    return this.#isPrefix(first) ? first : "";
  }

  #isPrefix(word: string): boolean {
    return (this.#starts.get(word) ?? 0) > 1;
  }
}

/** How many steps back a chain is followed: the tool that gives an id may need one itself. */
const STEPS = 2;

/** The tools that supply what these tools need. `supplyOf` gives the tools of a server. */
export function suppliersOf(
  tools: readonly { readonly name: string; readonly server?: string }[],
  limit: number,
  supplyOf: (server: string) => Supply,
  allowed: (tool: Tool) => boolean,
): Supplier[] {
  const have = new Set<Role>();
  for (const { name, server = "" } of tools) {
    const role = supplyOf(server).roles.get(name);
    if (role) have.add(role);
  }
  const found = new Map<Role, { supplier: Supplier; votes: number }>();
  const work = { looks: MOST_LOOKS };
  let asking = [...have];
  for (let steps = STEPS; steps > 0; steps--) {
    const next: Role[] = [];
    for (const asker of asking) {
      const { name: neededBy, server } = asker.tool;
      for (const need of asker.needs) {
        if (work.looks === 0) break;
        const best = supplyOf(server).supplier(asker, need, have, allowed, work);
        if (!best) continue;
        const supplier = { name: best.tool.name, server, param: need.param, neededBy };
        const entry = found.get(best) ?? { supplier, votes: 0 };
        entry.votes += steps * (need.strength === ID ? 2 : 1);
        found.set(best, entry);
        next.push(best);
      }
    }
    asking = next;
  }
  return [...found.values()]
    .sort((a, b) => b.votes - a.votes)
    .slice(0, Math.max(limit, 0))
    .map(({ supplier }) => supplier);
}

const byName = (a: Role, b: Role) => (a.tool.name < b.tool.name ? -1 : 1);

function push<K, V>(lists: Map<K, V[]>, key: K, value: V): void {
  const list = lists.get(key);
  if (list) list.push(value);
  else lists.set(key, [value]);
}

/**
 * Whether a tool gives many of the thing: "issue" for `list_issues`, and "pull" for
 * `list_pull_requests` where the tool that asks speaks of pull requests too.
 */
function gives({ core, many }: Phrase, thing: string, follow: readonly string[]): boolean {
  const head = core.at(-1)!;
  return many && (head === thing || (core.at(-2) === thing && follow.includes(head)));
}

/** The words of a description, without endings. */
function stemsOf(description: string): Set<string> {
  const words = split(description).filter(({ text, compound }) => !compound && !isStopWord(text));
  const stems = words.map(({ text }) => stem(text));
  return new Set(stems.flatMap((word) => [word, root(word) ?? word]));
}

/** Where the verb of a name stands, or -1. Words such as "post" count when there is no other. */
function verbOf(words: readonly string[]): number {
  if (isAfterMethod(words)) return 1;
  const clear = words.findIndex((word) => isVerb(word) && !ALSO_NOUNS.has(word));
  if (clear >= 0) return clear;
  return words.findIndex((word, at) => {
    const next = words[at + 1];
    return ALSO_NOUNS.has(word) && next !== undefined && !VIEWS.has(next);
  });
}

/** Whether the name starts with an HTTP method and a search, as `post-search` does. */
const isAfterMethod = ([first = "", second = ""]: readonly string[]) =>
  (first === "get" || first === "post") && FIND.has(second);

const isJoint = (word: string | undefined) => word === "and" || word === "or";

/** Whether the name joins another verb, as `find_or_create_user` does. */
const alsoActs = (words: readonly string[]) =>
  words.some((word, at) => ACT.has(word) && isJoint(words[at - 1]));

/** The places of the noun phrases in a name, up to the first preposition after one. */
function phrasesOf(words: readonly string[], places: readonly number[]): number[][] {
  const found: number[][] = [[]];
  for (const at of places) {
    const word = words[at]!;
    if (PREPOSITIONS.has(word) && found.some((phrase) => phrase.length > 0)) break;
    if (isJoint(word)) found.push([]);
    else if (isNoun(word)) found.at(-1)!.push(at);
  }
  return found.filter((phrase) => phrase.length > 0);
}

/** The things whose id or list a field of a result holds, such as "channel" for `channels[].id`. */
function held({ name, isList, parents }: ResultField): string[] {
  const words = wordsOf(name);
  const isId = [words[0], words.at(-1)].some((word) => word !== undefined && IDS.has(word));
  const things = words.filter(isContent);
  if (!isId) return isList ? things.filter((word) => !WRAPPERS.has(word)) : [];
  if (things.length > 0) return things.slice(-1);
  for (const parent of parents) {
    const holder = wordsOf(parent).findLast((word) => isContent(word) && !WRAPPERS.has(word));
    if (holder) return [holder];
  }
  return [];
}

/** The first word of a description: "list" for "Lists all orders". */
function firstWord(description: string): string {
  for (const token of description.split(/\s+/)) {
    const [first] = spelled(token);
    if (first !== undefined) return singular(first);
  }
  return "";
}

/** The words of a text that look like names of tools, compacted. */
const namesIn = (text: string) =>
  (text.match(/[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?/g) ?? [])
    .filter((token) => /[_-]|[a-z][A-Z]/.test(token))
    .slice(0, MOST_NAMED)
    .map(compact);
