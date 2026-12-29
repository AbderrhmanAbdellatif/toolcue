/**
 * `toolcue learn` reads the past sessions of the user's agents, and keeps the words that they used
 * when they needed a tool of an MCP server, and the mistakes that they made again and again when
 * they called it. `toolcue wrap` gives both to the next sessions.
 */
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { NPX } from "./client.js";
import { here, tilde, type Where } from "./hosts.js";
import {
  ABOUT,
  add,
  addMistakes,
  choose,
  learnedFile,
  readLearned,
  spread,
  writeLearned,
  type Learned,
} from "./learned.js";
import { filesIn, readSession, SOURCES, type Session, type Source } from "./sessions.js";

export interface Options {
  readonly agent?: string | undefined;
  readonly daily: boolean;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** So far back the first time. Claude Code deletes its sessions after 30 days. */
const FIRST = 90 * DAY;
const SERVERS = 12;
const TOOLS = 3;
const MISTAKES = 12;

type Name = keyof typeof SOURCES;

const say = (text: string) => console.log(text);
const note = (text: string) => console.error(`toolcue: ${text}`);
const count = (number: number, thing: string) =>
  `${number} ${thing}${number === 1 ? "" : thing.endsWith("ch") ? "es" : "s"}`;
const total = (numbers: readonly number[]) => numbers.reduce((sum, number) => sum + number, 0);

/** What one agent did, in a line. */
function line({ title }: Source, sessions: readonly Session[]): string {
  const calls = total(sessions.map((session) => session.calls));
  const searches = total(sessions.map((session) => session.searches));
  const answered = total(sessions.map((session) => session.answered));
  if (calls + searches === 0) return `${title}: no new calls of MCP tools`;
  const used = sessions.filter((session) => session.calls + session.searches > 0).length;
  const parts = [`${count(calls, "call")} of MCP tools in ${count(used, "session")}`];
  if (searches > 0) {
    parts.push(`${count(searches, "tool search")}, ${answered} showed a tool that was called next`);
  }
  return `${title}: ${parts.join(", ")}`;
}

/** The servers with the most words, and some of the words. */
function taught(learned: Learned): string[] {
  const others = spread(learned.servers);
  const servers = Object.entries(learned.servers)
    .map(([server, tools]) => {
      const own = Object.entries(tools)
        .map(([name, phrases]) => ({
          name,
          times: total(Object.values(phrases)),
          chosen: choose({ name, description: "" }, Object.entries(phrases), others),
        }))
        .filter(({ chosen }) => chosen.length > 0)
        .sort((a, b) => b.times - a.times);
      return { server, own };
    })
    .filter(({ own }) => own.length > 0)
    .sort((a, b) => b.own.length - a.own.length);
  if (servers.length === 0) return [];
  const tools = total(servers.map(({ own }) => own.length));
  const lines = servers
    .slice(0, SERVERS)
    .flatMap(({ server, own }) => [
      `  ${server}: ${count(own.length, "tool")}`,
      ...own.slice(0, TOOLS).map(({ name, chosen }) => `    ${name}: ${chosen.join("; ")}`),
    ]);
  const more = servers.length - SERVERS;
  if (more > 0) lines.push(`  and ${count(more, "more server")}`);
  return [`Words for ${count(tools, "tool")} of ${count(servers.length, "server")}:`, ...lines];
}

/** The mistakes of the most sessions, and what to do instead. */
function failing({ mistakes }: Learned): string[] {
  const all = Object.entries(mistakes)
    .flatMap(([server, tools]) =>
      Object.entries(tools).flatMap(([tool, own]) => own.map((one) => ({ server, tool, ...one }))),
    )
    .filter(({ hint }) => hint !== "")
    .sort((a, b) => b.sessions - a.sessions || b.calls - a.calls);
  if (all.length === 0) return [];
  const lines = all.slice(0, MISTAKES).map(({ server, tool, hint, calls, sessions }) => {
    return `  ${server}, ${tool}: ${count(calls, "call")} in ${sessions} sessions\n    ${hint}`;
  });
  const more = all.length - MISTAKES;
  if (more > 0) lines.push(`  and ${count(more, "more mistake")}`);
  return ["Calls that failed the same way in several sessions, and what helps:", ...lines];
}

export async function learn({ agent, daily }: Options, where: Where = here()): Promise<number> {
  const names = Object.keys(SOURCES) as Name[];
  if (agent !== undefined && !(names as string[]).includes(agent)) {
    throw new Error(`--agent is one of ${names.join(", ")}`);
  }
  const file = learnedFile(where);
  let old: Learned | undefined;
  try {
    old = readLearned(file);
  } catch (error) {
    const why = (error as Error).message;
    throw new Error(`${tilde(file, where)} cannot be read. Delete it to start again. ${why}`);
  }
  const now = new Date();
  const until: Record<string, string> = { ...old?.until };
  const seen = new Set<string>();
  const sessions: Session[] = [];
  const lines: string[] = [];
  for (const name of names.filter((name) => agent === undefined || name === agent)) {
    const source: Source = SOURCES[name];
    const since = until[name] ?? new Date(now.getTime() - FIRST).toISOString();
    until[name] = now.toISOString();
    const changedSince = (time: number) =>
      source.folders(where).flatMap((folder) => filesIn(folder, time));
    // Words count once, but a mistake shows only if all sessions are seen together.
    const files = changedSince(now.getTime() - FIRST);
    if (files.length === 0) continue;
    const sizes = files.map((path) => statSync(path, { throwIfNoEntry: false })?.size ?? 0);
    note(
      `reading ${count(files.length, "session")} of ${source.title}, ${Math.ceil(total(sizes) / 1e6)} MB`,
    );
    const own: Session[] = [];
    for (const path of files) {
      try {
        own.push(await readSession(path, source, [since, until[name]], seen));
      } catch (error) {
        note(`${tilde(path, where)} cannot be read: ${(error as Error).message}`);
      }
    }
    sessions.push(...own);
    if (changedSince(Date.parse(since)).length > 0) lines.push(line(source, own));
  }
  const servers = add({ servers: old?.servers ?? {} }, sessions);
  const mistakes = addMistakes({ mistakes: old?.mistakes ?? {} }, sessions, now);
  const only = daily ? agent : old?.only;
  const often = daily || (old?.daily ?? false);
  const learned = { about: ABOUT, until, daily: often, only, servers, mistakes };
  if (old !== undefined || sessions.length > 0 || daily) writeLearned(file, learned);
  rmSync(busy(file), { recursive: true, force: true });
  const words = taught(learned);
  const failed = failing(learned);
  if (lines.length === 0) {
    const whose = agent === undefined ? "Claude Code, Codex or Pi" : SOURCES[agent as Name].title;
    lines.push(`No new sessions of ${whose}.`);
  }
  const parts = [lines, failed, words].map((part) => part.join("\n"));
  say(parts.filter(Boolean).join("\n\n"));
  if (words.length + failed.length === 0) return 0;
  const again = often ? " It learns again by itself, once a day." : "";
  say(
    `\nKept in ${tilde(file, where)}, and nothing left this computer.\n"toolcue wrap" adds the best of it to the descriptions, when your agents start the next time.${again} To put your servers behind it: ${NPX} doctor --fix`,
  );
  return 0;
}

/** A folder that is there while something learns in the background. */
const busy = (file: string) => `${file}.busy`;

/**
 * Learns in the background, if the user wants it every day and the last time was before today. An
 * agent starts its servers at the same moment, and one of them is enough.
 */
export function learnDaily(file: string, { daily, until, only }: Learned): void {
  const last = Math.max(...Object.values(until).map((time) => Date.parse(time)));
  if (!daily || Date.now() - last < DAY) return;
  const mark = busy(file);
  try {
    if (Date.now() - statSync(mark).mtimeMs > HOUR) rmSync(mark, { recursive: true });
  } catch {}
  try {
    mkdirSync(mark);
  } catch {
    return;
  }
  const program = fileURLToPath(new URL("./cli.js", import.meta.url));
  const agent = only === undefined ? [] : ["--agent", only];
  const child = spawn(process.execPath, [program, "learn", ...agent], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.on("error", () => {});
  child.unref();
}
