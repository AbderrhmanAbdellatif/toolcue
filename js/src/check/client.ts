import { spawn, type ChildProcess, type SpawnOptions, type StdioOptions } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Readable } from "node:stream";

/** How a client starts or reaches a server, as in the files of MCP clients. */
export interface Server {
  readonly command?: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** What the agent gets in place of the instructions of the server. */
  readonly instructions?: string;
  /** Only these tools are on. In both lists, `*` stands for any letters. */
  readonly enabledTools?: readonly string[];
  readonly disabledTools?: readonly string[];
  /** Only the tools are on that say that they change nothing. */
  readonly readOnly?: boolean;
}

/** What a server says about itself and its tools. */
export interface Listing {
  readonly name: string;
  readonly instructions: string;
  readonly tools: readonly unknown[];
}

type Json = Readonly<Record<string, unknown>>;

interface Message extends Json {
  readonly id?: number;
  readonly method?: string;
  readonly result?: Json;
  readonly error?: { readonly message?: string };
}

interface Connection {
  /** Sends a message, and gives the answer to a request. */
  send(message: Message, headers?: Readonly<Record<string, string>>): Promise<Message | undefined>;
  /** The last that the server wrote for people. */
  said(): string;
  close(): Promise<void>;
}

/** The server answered, and does not do what was asked. */
class Refusal extends Error {}

const INITIALIZE = "2025-11-25";
/** The first revision without `initialize`. */
const STATELESS = "2026-07-28";
const PACKAGE = readFileSync(new URL("../../package.json", import.meta.url), "utf8");
export const VERSION: string = JSON.parse(PACKAGE).version;
/** A command that runs this version: under the plain name, `npx` may keep an older one. */
export const NPX = `npx toolcue@${VERSION}`;
const ABOUT = { name: "toolcue", version: VERSION };
const PAGES = 100;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Asks a server for its tools. It gets `patience` milliseconds for all of it. */
export async function list(server: Server, patience: number): Promise<Listing> {
  const connection = server.url === undefined ? start(server) : reach(server.url, server.headers);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const waited = `no answer within ${patience / 1000} seconds`;
      reject(new Error(`${waited}. ${connection.said()}`.trim()));
    }, patience);
  });
  try {
    return await Promise.race([ask(connection), late]);
  } catch (error) {
    const cause = (error as Error).cause;
    throw cause instanceof Error ? cause : error;
  } finally {
    clearTimeout(timer);
    await connection.close();
  }
}

async function ask(connection: Connection): Promise<Listing> {
  let last = 0;
  let headers: Readonly<Record<string, string>> = {};
  let meta: Json = {};
  const request = async (method: string, params: Json): Promise<Json> => {
    const id = ++last;
    const answer = await connection.send(
      { jsonrpc: "2.0", id, method, params: { ...params, ...meta } },
      Object.keys(meta).length > 0 ? { ...headers, "Mcp-Method": method } : headers,
    );
    if (answer?.error !== undefined) throw new Refusal(answer.error.message ?? "an error");
    if (!isObject(answer?.result)) throw new Error(`no result for ${method}`);
    return answer.result;
  };
  const about = async (): Promise<Json> => {
    try {
      const hello = await request("initialize", {
        protocolVersion: INITIALIZE,
        capabilities: {},
        clientInfo: ABOUT,
      });
      if (hello.protocolVersion !== STATELESS) {
        headers = { "MCP-Protocol-Version": String(hello.protocolVersion) };
        await connection.send({ jsonrpc: "2.0", method: "notifications/initialized" }, headers);
        return hello;
      }
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
    }
    headers = { "MCP-Protocol-Version": STATELESS };
    meta = {
      _meta: {
        "io.modelcontextprotocol/protocolVersion": STATELESS,
        "io.modelcontextprotocol/clientInfo": ABOUT,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    };
    const found = await request("server/discover", {});
    const own = isObject(found._meta) ? found._meta["io.modelcontextprotocol/serverInfo"] : {};
    return { serverInfo: own, ...found };
  };
  const hello = await about();
  const tools: unknown[] = [];
  let cursor: unknown;
  for (let page = 0; page < PAGES; page++) {
    const { tools: some, nextCursor } = await request("tools/list", cursor ? { cursor } : {});
    if (Array.isArray(some)) tools.push(...some);
    cursor = nextCursor;
    if (!cursor) break;
  }
  const info = isObject(hello.serverInfo) ? hello.serverInfo : {};
  return {
    name: typeof info.name === "string" ? info.name : "",
    instructions: typeof hello.instructions === "string" ? hello.instructions : "",
    tools,
  };
}

/** The variables that every program needs. The others may be secrets that are not for this server. */
const COMMON = [
  "APPDATA",
  "COMSPEC",
  "HOME",
  "HOMEDRIVE",
  "HOMEPATH",
  "LANG",
  "LOCALAPPDATA",
  "LOGNAME",
  "PATH",
  "PATHEXT",
  "PROGRAMDATA",
  "PROGRAMFILES",
  "SHELL",
  "SYSTEMDRIVE",
  "SYSTEMROOT",
  "TEMP",
  "TERM",
  "TMP",
  "TMPDIR",
  "USER",
  "USERNAME",
  "USERPROFILE",
  "WINDIR",
];

const WINDOWS = process.platform === "win32";
/**
 * `npx` and `uvx` are scripts on Windows, which only a shell starts, and a shell needs quotes. A
 * backslash before a quote, also before the closing one, has to be doubled.
 */
const quoted = (text: string) =>
  /^[\w./:\\@=+-]+$/.test(text)
    ? text
    : `"${text.replace(/(\\*)"/g, '$1$1""').replace(/\\+$/, "$&$&")}"`;

/** Starts a local server. */
export function launch(
  { command = "", args = [], env, cwd }: Server,
  more: Pick<SpawnOptions, "detached"> & { readonly stderr: "pipe" | "inherit" },
): ChildProcess {
  const { stderr, detached } = more;
  const stdio: StdioOptions = ["pipe", "pipe", stderr];
  const options = { cwd, env, detached, windowsHide: true, stdio };
  const child = WINDOWS
    ? spawn([command, ...args].map(quoted).join(" "), { ...options, shell: true })
    : spawn(command, args, options);
  child.stdin?.on("error", () => {});
  return child;
}

/** Reads lines. `readline` also ends them at signs that JSON allows within a text. */
export async function eachLine(input: Readable, use: (line: string) => void): Promise<void> {
  let line = "";
  for await (const part of input.setEncoding("utf8")) {
    const [first, ...others] = (part as string).split("\n");
    line += first;
    for (const other of others) {
      use(line);
      line = other;
    }
  }
  if (line !== "") use(line);
}

function start(server: Server): Connection {
  const common = Object.entries(process.env).filter(([name]) =>
    COMMON.includes(name.toUpperCase()),
  );
  const env = { ...Object.fromEntries(common), ...server.env } as Record<string, string>;
  const child = launch({ ...server, env }, { detached: !WINDOWS, stderr: "pipe" });
  const waiting = new Map<number, (message: Message) => void>();
  let said = "";
  const last = () => said.trim();
  child.stderr!.on("data", (text) => (said = (said + text).slice(-2000)));
  const over = new Promise<never>((_, reject) => {
    child.once("error", reject);
    child.once("close", (code) => reject(new Error(`it stopped with code ${code}. ${last()}`)));
  });
  over.catch(() => {});
  const write = (message: Message) => child.stdin!.write(`${JSON.stringify(message)}\n`);
  const hear = (message: Message | undefined) => {
    if (message === undefined || message.id === undefined) return;
    if (message.method === undefined) return waiting.get(message.id)?.(message);
    if (message.method === "ping") write({ jsonrpc: "2.0", id: message.id, result: {} });
    else {
      const error = { code: -32601, message: "Method not found" };
      write({ jsonrpc: "2.0", id: message.id, error });
    }
  };
  void eachLine(child.stdout!, (line) => hear(parsed(line)));
  return {
    async send(message) {
      const { id } = message;
      const answer = id && new Promise<Message>((resolve) => waiting.set(id, resolve));
      write(message);
      return answer ? Promise.race([answer, over]) : undefined;
    },
    said: last,
    close: () => stop(child),
  };
}

function parsed(text: string): Message | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Ends a server and what it has started. It may end on its own when its input does. */
async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
  const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  const wait = (time: number) => new Promise<void>((resolve) => setTimeout(resolve, time).unref());
  child.stdin?.end();
  await Promise.race([gone, wait(500)]);
  if (child.exitCode !== null) return;
  if (WINDOWS) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else kill(child.pid, "SIGTERM");
  await Promise.race([gone, wait(2000)]);
  if (!WINDOWS && child.exitCode === null) kill(child.pid, "SIGKILL");
}

function kill(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {}
}

function reach(url: string, own: Readonly<Record<string, string>> = {}): Connection {
  let session: string | undefined;
  /** For answers that the server keeps open without an end. */
  const end = new AbortController();
  const headers = () => (session === undefined ? own : { ...own, "Mcp-Session-Id": session });
  return {
    async send(message, more) {
      const response = await fetch(url, {
        method: "POST",
        signal: end.signal,
        headers: {
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
          ...headers(),
          ...more,
        },
        body: JSON.stringify(message),
      });
      session = response.headers.get("mcp-session-id") ?? session;
      if (message.id === undefined) return void (await response.body?.cancel());
      const events = response.headers.get("content-type")?.includes("text/event-stream");
      const answer = events ? await inEvents(response, message.id) : parsed(await response.text());
      if (answer?.error !== undefined || answer?.result !== undefined) return answer;
      if (response.status === 401 || response.status === 403) {
        throw new Error(`it wants a sign-in (${response.status}). Put a token in its "headers"`);
      }
      throw new Error(`the answer to ${message.method} was ${response.status} without a result`);
    },
    said: () => "",
    async close() {
      end.abort();
      if (session === undefined) return;
      const signal = AbortSignal.timeout(2000);
      await fetch(url, { method: "DELETE", headers: headers(), signal }).catch(() => {});
    },
  };
}

/** The answer in a stream of events, which can also hold other messages. */
async function inEvents(response: Response, id: number): Promise<Message | undefined> {
  if (response.body === null) return undefined;
  const decoder = new TextDecoder();
  let text = "";
  for await (const part of response.body) {
    text += decoder.decode(part, { stream: true });
    const events = text.split(/\r\n\r\n|\n\n|\r\r/);
    text = events.pop()!;
    for (const event of events) {
      const lines = event.split(/\r\n|\n|\r/).filter((line) => line.startsWith("data:"));
      const message = parsed(lines.map((line) => line.slice(5)).join("\n"));
      if (message?.id === id && message.method === undefined) return message;
    }
  }
  return undefined;
}
