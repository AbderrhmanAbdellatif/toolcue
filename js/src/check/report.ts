import type { Report, SearchReport, ToolReport } from "./check.js";
import { NPX, VERSION } from "./client.js";
import type { Known } from "./known.js";
import { hasPlainParameters, type Definition } from "./searches.js";

/** So many searches of a tool go into its description, and the others stay for the check. */
const EXAMPLES = 3;
const SEARCHES = 2 * EXAMPLES;
/** Tools that are shown more often than this need no advice. */
const GOOD = 0.9;
const ADVISED = 5;
const MISSING = 10;
const LISTED = 10;
/** A difference of two points can be chance. */
const NOTABLE = 0.03;
/** The npm package has no docs, so these are the ones on GitHub, at the tag of this version. */
const DOCS = `https://github.com/AbderrhmanAbdellatif/toolcue/blob/v${VERSION}/docs`;

const percent = (share: number | null) => (share === null ? "-" : `${Math.round(100 * share)}%`);
const count = (number: number, thing: string) => `${number} ${thing}${number === 1 ? "" : "s"}`;

type Named = Pick<Definition, "server" | "name">;

/** The short name of a tool, or `server/name` if two servers have it. */
function labels(tools: readonly Definition[]): (tool: Named) => string {
  const names = tools.map(({ name }) => name);
  return ({ server, name }) =>
    server && names.indexOf(name) !== names.lastIndexOf(name) ? `${server}/${name}` : name;
}

function listed(names: readonly string[]): string {
  const more = names.length - LISTED;
  return more > 0 ? `${names.slice(0, LISTED).join(", ")} and ${more} more` : names.join(", ");
}

/** Where the searches are from: the file of the user, and those of popular servers. */
export interface Sources {
  readonly file?: string | undefined;
  readonly popular?: readonly Known[];
}

/** The result for people. What matters most is at the end, where a terminal stops. */
export function print(
  report: Report,
  tools: readonly Definition[],
  { file = "toolcue.json", popular = [] }: Sources = {},
): string {
  const label = labels(tools);
  const checked = report.tools.filter(({ found }) => found !== null);
  const parts = [
    ...checked.map((tool) => details(label(tool), tool, report.agents.length)),
    ...problems(report, tools, label),
    checked.length > 0 && byAgent(report),
    instructions(report),
    summary(report, tools),
    ...popular.map(({ server, searches }) => {
      const some = count(Object.keys(searches).length, "tool");
      return `The searches for ${some} come with toolcue (${server}). Your own in a file take their place.`;
    }),
    advice(checked, label),
    checked.length === 0 && start(report, tools, file),
  ];
  return `${parts.filter(Boolean).join("\n\n")}\n`;
}

const hasExamples = ({ searches }: ToolReport) => searches.some((one) => one.isExample);

function details(name: string, tool: ToolReport, agents: number) {
  const { found, withoutExamples, searches, missingWords } = tool;
  const width = String(agents).length;
  const lines = searches.map(({ text, isExample, foundBy, instead }) => {
    const share = `${String(foundBy.length).padStart(width)} of ${agents}`;
    const other = foundBy.length < agents && instead ? `  (first: ${instead})` : "";
    return `  ${share}  ${text}${isExample ? "  (an example in the description, does not count)" : other}`;
  });
  if (missingWords.length > 0) {
    lines.push(`  Not in its definition: ${missingWords.slice(0, MISSING).join(", ")}`);
  }
  const before = hasExamples(tool) ? ` (${percent(withoutExamples)} without the examples)` : "";
  return [`${name}: ${percent(found)}${before}`, ...lines].join("\n");
}

function problems(report: Report, tools: readonly Definition[], label: (tool: Named) => string) {
  const silent = tools.filter(({ description }) => description.trim() === "");
  const odd = tools.filter(({ schema }) => !hasPlainParameters(schema));
  const open = report.tools.filter(({ searches }) => searches.length === 0);
  const given = report.tools.filter(({ searches, found }) => searches.length > 0 && found === null);
  return [
    silent.length > 0 && `Without a description: ${listed(silent.map(label))}`,
    odd.length > 0 &&
      `Some agents leave these out, because of a parameter name: ${listed(odd.map(label))}. Names of up to 64 of a-z, A-Z, 0-9, "_", "." and "-" are safe.`,
    given.length > 0 &&
      `Every search is an example in the description: ${listed(given.map(label))}. Write others for this check.`,
    open.length > 0 &&
      open.length < tools.length &&
      `Without searches: ${listed(open.map(label))}. With --prompt, you get a prompt for them.`,
  ];
}

function byAgent({ agents }: Report): string {
  const sorted = [...agents].sort((a, b) => b.found! - a.found!);
  const all = sorted.map(
    (one) => `${one.name} ${percent(one.found)} (${percent(one.withExamples)})`,
  );
  return `By agent: ${all.join(", ")}. In brackets: if the descriptions had the other searches as examples.`;
}

/** Where the instructions of a server hide its tools. */
function instructions({ instructions }: Report): string {
  const change = (instructions?.agents ?? [])
    .filter(({ found, without }) => without! - found! >= NOTABLE)
    .map(({ name, found, without }) => `${name} ${percent(without)} instead of ${percent(found)}`);
  if (change.length === 0) return "";
  const words = count(instructions!.words, "word");
  return `The server instructions have ${words}, and some agents search them with every tool. Without them, the right tool would be shown more often: by ${change.join(", by ")} of the time. A few words do little harm.`;
}

const THEN = "If the descriptions had the other searches as examples, it would be";

function summary(report: Report, tools: readonly Definition[]): string {
  const { found, among, agents } = report;
  const servers = [...new Set(tools.map(({ server }) => server))].filter(Boolean).join(", ");
  const place = among > 0 ? `, among ${count(among, "tool")} of other servers` : "";
  const first = `${servers || "The file"}: ${count(tools.length, "tool")}${place}.`;
  if (found === null) return first;
  const before = report.tools.some(hasExamples)
    ? ` Without the examples in the descriptions, it would be ${percent(report.withoutExamples)}.`
    : "";
  const then = report.withExamples! > found ? ` ${THEN} ${percent(report.withExamples)}.` : "";
  return `${first}\nThe searches of ${agents.length} agents and frameworks show the right tool ${percent(found)} of the time.${before}${then}`;
}

const counts = ({ isExample }: SearchReport) => !isExample;

/**
 * The searches for the description: every second one, from the least found on. The others are then
 * about as hard to find, so the next report shows what the examples changed.
 */
export function examples({ searches }: ToolReport): string[] {
  return searches
    .filter(counts)
    .sort((a, b) => a.foundBy.length - b.foundBy.length)
    .filter((_, at) => at % 2 === 0)
    .slice(0, EXAMPLES)
    .map(({ text }) => text);
}

function advice(checked: readonly ToolReport[], label: (tool: Named) => string): string {
  const weak = checked
    .filter(({ found, searches }) => found! < GOOD && searches.filter(counts).length > EXAMPLES)
    .sort((a, b) => a.found! - b.found!);
  if (weak.length === 0) return "";
  const lines = weak.slice(0, ADVISED).map((tool) => {
    return `  ${label(tool)}: For example: ${examples(tool).join("; ")}.`;
  });
  const more = weak.length > ADVISED ? `\n  and ${count(weak.length - ADVISED, "more tool")}` : "";
  return `What helps: some of the searches in the description, as examples. They no longer count here, and the others show what it changed.\n${lines.join("\n")}${more}\nIf the server is not yours, "toolcue wrap" gives your agent such descriptions: see ${NPX} --help`;
}

function start(report: Report, tools: readonly Definition[], file: string): string {
  const text = prompt(report, tools);
  if (text === "") return "";
  const line = "-".repeat(10);
  return `There are no searches yet. A model can write them. Give it this, and put its answer into ${file}, next to the "mcpServers":\n\n${line}\n${text}\n${line}`;
}

/** What to ask a model, to get searches for the tools that have none. */
export function prompt(report: Report, tools: readonly Definition[]): string {
  const label = labels(tools);
  const open = tools.filter((_, at) => report.tools[at]!.searches.length === 0);
  if (open.length === 0) return "";
  const lines = open.map((tool) => {
    const names = Object.keys((tool.schema.properties as object | undefined) ?? {});
    const words = tool.description.replace(/\s+/g, " ").trim();
    const about = words.length > 300 ? `${words.slice(0, 300)}...` : words;
    return `- ${label(tool)}: ${about}${names.length > 0 ? ` (${names.join(", ")})` : ""}`;
  });
  return `An AI agent has hundreds of tools and finds them with a search by words. Write what agents search for when their user needs the tools below: ${SEARCHES} searches for each tool, two to seven words each, such as "send email message" or "cancel hotel booking". An agent knows the task of its user and has never seen these tools, so use the words that the task brings to mind and other words for the same, not the wording of the definitions. If users write in other languages too, add searches in those. Answer with JSON only: {"searches": {"tool name": ["...", "..."]}}

${lines.join("\n")}`;
}

/** Tools that are shown less often than this are named by `doctor`. */
const SELDOM = 0.5;
const NAMED = 3;

/** What `doctor` knows about one server for one agent. */
export type Diagnosis =
  | { readonly name: string; readonly problem: string }
  | {
      readonly name: string;
      readonly tools: number;
      /** Tools that the model gets without a search. */
      readonly direct: number;
      readonly wrapped: boolean;
      /** The version of `wrap` before it, if that is too old to help with these. */
      readonly outdated: string | undefined;
      /** Tools for which past sessions have words that no `wrap` adds yet. */
      readonly words: number;
      /** Tools whose calls keep failing, and for which no `wrap` gives a hint yet. */
      readonly failing: readonly string[];
      /** Whether its `wrap` lets calls of tools through that are off. */
      readonly lets: boolean;
      readonly checked: readonly ToolReport[];
      /** Tools with parameter names that some agents leave out. */
      readonly odd: readonly string[];
      /** A server with a URL, where `wrap` would help but `--fix` cannot put it. */
      readonly remote: boolean;
      /** A server of a plugin, where `wrap` would help but `--fix` does not put it. */
      readonly plugin: boolean;
    };

function diagnosis(server: Diagnosis): string {
  if ("problem" in server) return `${server.name}: ${server.problem}`;
  const { name, tools, direct, wrapped, outdated, words, failing, checked } = server;
  const { lets, odd, remote, plugin } = server;
  const rows = checked.filter(({ found }) => found !== null);
  const searched = rows.reduce((sum, row) => sum + row.searches.filter(counts).length, 0);
  const mean = (of: (row: ToolReport) => number) =>
    rows.reduce((sum, row) => sum + of(row) * row.searches.filter(counts).length, 0) / searched;
  const how = wrapped
    ? "behind toolcue wrap already"
    : direct === tools
      ? "all shown without a search"
      : rows.length === 0
        ? `no searches for them. "${NPX} doctor --prompt" asks a model for some`
        : `shown ${percent(mean((row) => row.found!))} of the time, ${percent(mean((row) => row.withExamples!))} with toolcue wrap`;
  const lines = [`${name}: ${count(tools, "tool")}, ${how}`];
  if (direct > 0 && direct < tools) lines.push(`  ${count(direct, "tool")} shown without a search`);
  if (!wrapped || outdated !== undefined) {
    const adds = outdated === undefined ? "wrap adds" : `${outdated} does not add`;
    const says = outdated === undefined ? "wrap says" : `${outdated} does not say`;
    if (words > 0) {
      lines.push(
        `  your past sessions have words for ${count(words, "tool")}, which toolcue ${adds}`,
      );
    }
    if (failing.length > 0) {
      lines.push(
        `  calls keep failing the same way: ${listed(failing)}. toolcue ${says} what helps`,
      );
    }
  }
  if (lets) lines.push(`  toolcue ${outdated} lets calls of the tools through that its file turns off`);
  if (outdated !== undefined) lines.push(`  write toolcue@${VERSION} in the settings`);
  if (!wrapped) {
    const seldom = rows.filter(({ found }) => found! < SELDOM).sort((a, b) => a.found! - b.found!);
    for (const { name, found, missingWords } of seldom.slice(0, NAMED)) {
      const words = missingWords.slice(0, MISSING).join(", ");
      const lacks = words && `, not in its definition: ${words}`;
      lines.push(`  seldom found: ${name} ${percent(found)}${lacks}`);
    }
    if (odd.length > 0) {
      lines.push(
        `  parameter names that some agents leave out: ${listed(odd)}. toolcue wrap moves them into the descriptions`,
      );
    }
    if (plugin) lines.push(`  from a plugin: --fix leaves it. ${DOCS}/CHECK.md says how to wrap it`);
    if (remote) lines.push(`  a URL server: --fix leaves it. ${DOCS}/WRAP.md shows how to wrap it`);
  }
  return lines.join("\n");
}

/** What `doctor` says about one agent. */
export function section(
  head: string,
  about: string,
  servers: readonly Diagnosis[],
  report: Report | null,
): string {
  const rows = servers.map((server) => `  ${diagnosis(server).replace(/\n/g, "\n  ")}`);
  const parts = [`${head}\n${about}`, rows.join("\n"), report ? instructions(report) : ""];
  return parts.filter(Boolean).join("\n\n");
}
