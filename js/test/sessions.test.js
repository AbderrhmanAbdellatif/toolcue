import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { add, choose, phrase, spread, taughtFor } from "../dist/check/learned.js";
import { Reader, SOURCES } from "../dist/check/sessions.js";
import { improver } from "../dist/check/wrap.js";

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const CLI = here("../dist/check/cli.js");
const FAKE = here("../fixtures/server.js");
const root = mkdtempSync(join(tmpdir(), "toolcue-learn-"));
after(() => rmSync(root, { recursive: true, maxRetries: 5 }));

const NONE = new Set();
const search = (text) => ({ text, from: "search" });
const said = (text) => ({ text, from: "said" });

const DAY = 86_400_000;

/** The lines of a session file, from some days ago. */
function lines(entries, days = 8) {
  const start = Date.now() - days * DAY;
  return entries.map((entry, at) => {
    const timestamp = new Date(start + at).toISOString();
    return typeof entry === "string" ? entry : JSON.stringify({ timestamp, ...entry });
  });
}

function read({ steps }, entries) {
  const reader = new Reader();
  for (const line of lines(entries)) for (const step of steps(JSON.parse(line))) reader.read(step);
  return reader.end();
}

const claude = {
  user: (...content) => ({ type: "user", message: { role: "user", content } }),
  agent: (...content) => ({ type: "assistant", message: { role: "assistant", content } }),
  text: (text) => ({ type: "text", text }),
  use: (id, name, input = {}) => ({ type: "tool_use", id, name, input }),
  find: (id, query) => ({ type: "tool_use", id, name: "ToolSearch", input: { query } }),
  result: (id, content) => ({ type: "tool_result", tool_use_id: id, content }),
  tool: (name) => ({ type: "tool_reference", tool_name: name }),
};
const { user, agent, text, use, find, result, tool } = claude;

test("Claude Code: a search and what was said teach the tool that was called", () => {
  const session = read(SOURCES["claude-code"], [
    { type: "user", message: { role: "user", content: "Report it." } },
    agent(text("I'll look for a tool.")),
    agent(find("1", "+tickets report a bug")),
    user(result("1", [tool("mcp__tickets__create"), tool("mcp__tickets__list"), tool("WebFetch")])),
    agent(text("Found it.\n\nNow I'll file the crash:")),
    agent(use("2", "mcp__tickets__create", { title: "x" })),
    user(result("2", "Created.")),
    agent(use("3", "mcp__tickets__close")),
    user(result("3", [{ type: "text", text: "Done." }])),
    { type: "system", content: "x" },
  ]);
  assert.deepEqual(session.lessons, [
    { tool: "mcp__tickets__create", text: "+tickets report a bug", from: "search" },
    { tool: "mcp__tickets__create", text: "Found it.\n\nNow I'll file the crash:", from: "said" },
  ]);
  assert.deepEqual([session.calls, session.searches, session.answered], [2, 1, 1]);
  assert.deepEqual(
    [...session.tools],
    ["create", "list", "close"].map((name) => `mcp__tickets__${name}`),
  );
});

test("Claude Code: definitions in a text count too, and names that it asks for do not", () => {
  const listing = `<functions>\n<function>{"description": "See mcp__a__c.", "name": "mcp__a__b"}</function>\n</functions>`;
  const { lessons, searches } = read(SOURCES["claude-code"], [
    agent(find("1", "select:mcp__a__b"), find("2", "open door")),
    user(result("1", [tool("mcp__a__b")]), result("2", [text(listing)])),
    agent(use("3", "mcp__a__c"), use("4", "mcp__a__b"), use("5", "mcp__a__b")),
  ]);
  assert.deepEqual(lessons, [{ tool: "mcp__a__b", text: "open door", from: "search" }]);
  assert.equal(searches, 1);
});

test("a text before calls of several tools teaches none of them", () => {
  const { lessons } = read(SOURCES["claude-code"], [
    agent(text("Checking both."), use("1", "mcp__a__b"), use("2", "mcp__a__c")),
    user(result("1", "x"), result("2", "x")),
    agent(text("Once more."), use("3", "mcp__a__b"), use("4", "mcp__a__b"), use("5", "Bash")),
  ]);
  assert.deepEqual(lessons, [{ tool: "mcp__a__b", text: "Once more.", from: "said" }]);
});

test("what an agent says before it repeats a call that failed teaches nothing", () => {
  const step = (id, words) => agent(text(words), use(id, "mcp__a__b", { page: 1 }));
  const { lessons } = read(SOURCES["claude-code"], [
    step("1", "Reading the page."),
    user({ ...result("1", "page is not a number"), is_error: true }),
    step("2", "Passing it as text."),
    user(result("2", "ok")),
    step("3", "Reading the next page."),
  ]);
  assert.deepEqual(
    lessons.map(({ text }) => text),
    ["Reading the page.", "Reading the next page."],
  );
});

test("a search that failed teaches too, if the next one asks the same in other words", () => {
  const { lessons, answered } = read(SOURCES["claude-code"], [
    agent(find("1", "weather today")),
    user(result("1", [])),
    agent(find("2", "defect report ticket")),
    user(result("2", [tool("mcp__a__x")])),
    agent(find("3", "report ticket")),
    user(result("3", [tool("mcp__a__y")])),
    agent(find("4", "create ticket report")),
    user(result("4", [tool("mcp__a__x"), tool("mcp__a__create")])),
    agent(use("5", "mcp__a__create")),
    user(result("5", "ok")),
    agent(find("6", "close ticket report")),
    user(result("6", [tool("mcp__a__close")])),
    agent(use("7", "mcp__a__close"), use("8", "mcp__a__x")),
  ]);
  const texts = (name) => lessons.filter(({ tool }) => tool === name).map(({ text }) => text);
  assert.deepEqual(texts("mcp__a__create"), [
    "create ticket report",
    "report ticket",
    "defect report ticket",
  ]);
  assert.deepEqual(texts("mcp__a__close"), ["close ticket report"]);
  // The second search had shown it.
  assert.deepEqual(texts("mcp__a__x"), ["create ticket report", "report ticket"]);
  assert.equal(answered, 2);
});

test("searches for the agent's own tools do not count", () => {
  const { lessons, searches, answered, tools } = read(SOURCES["claude-code"], [
    agent(find("1", "fetch page")),
    user(result("1", [tool("WebFetch"), tool("WebSearch")])),
    agent(use("2", "WebFetch")),
    user(result("2", "x")),
    agent(find("3", "zorkmid")),
    user(result("3", [])),
  ]);
  assert.deepEqual([lessons, searches, answered, tools.size], [[], 1, 0, 0]);
});

test("Codex: namespaces, older names and scripts", () => {
  const item = (payload) => ({ type: "response_item", payload });
  const message = (role, text) =>
    item({ type: "message", role, content: [{ type: "output_text", text }] });
  const { lessons, calls, answered } = read(SOURCES.codex, [
    { type: "session_meta", payload: { cwd: "/" } },
    message("user", "Report it."),
    item({ type: "tool_search_call", call_id: "1", arguments: { query: "report bug", limit: 8 } }),
    item({
      type: "tool_search_output",
      call_id: "1",
      tools: [
        { type: "namespace", name: "mcp__tickets", tools: [{ type: "function", name: "create" }] },
        { type: "function", name: "mcp__other__tool" },
      ],
    }),
    message("assistant", "I’m filing the crash."),
    item({ type: "function_call", call_id: "2", namespace: "mcp__tickets", name: "create" }),
    item({ type: "function_call_output", call_id: "2", output: "ok" }),
    item({ type: "function_call", call_id: "3", name: "mcp__other__tool", arguments: "{}" }),
    item({ type: "function_call_output", call_id: "3", output: "ok" }),
    message("assistant", "Now the overview."),
    item({
      type: "custom_tool_call",
      call_id: "4",
      name: "exec",
      input:
        'const all = await tools.mcp__tickets__list_all({});\ntext(tools["mcp__tickets__list_all"]);',
    }),
  ]);
  assert.deepEqual(lessons, [
    { tool: "mcp__tickets__create", text: "report bug", from: "search" },
    { tool: "mcp__tickets__create", text: "I’m filing the crash.", from: "said" },
    { tool: "mcp__other__tool", text: "report bug", from: "search" },
    { tool: "mcp__tickets__list_all", text: "Now the overview.", from: "said" },
  ]);
  assert.deepEqual([calls, answered], [4, 1]);
});

test("Pi: its search and its code mode", () => {
  const message = (own) => ({ type: "message", message: own });
  const call = (id, name, own) => ({ type: "toolCall", id, name, arguments: own });
  const { lessons } = read(SOURCES.pi, [
    message({ role: "user", content: "Report it." }),
    message({ role: "assistant", content: [call("1", "tool_search", { query: "report bug" })] }),
    message({
      role: "toolResult",
      toolCallId: "1",
      content: [],
      details: { loaded: ["mcp__tickets__create", "own_tool"] },
    }),
    message({ role: "assistant", content: [call("2", "mcp__tickets__create", {})] }),
    message({ role: "toolResult", toolCallId: "2", content: [], details: undefined }),
    message({
      role: "assistant",
      content: [
        text("Closing it."),
        call("3", "codemode", { code: "return tools.mcp__tickets__close({ id: 1 })" }),
      ],
    }),
  ]);
  assert.deepEqual(lessons, [
    { tool: "mcp__tickets__create", text: "report bug", from: "search" },
    { tool: "mcp__tickets__close", text: "Closing it.", from: "said" },
  ]);
});

test("a name of a tool in a file that the agent writes is no call", () => {
  const mention = "Run tools.mcp__tickets__create_ticket({}) from a script.";
  const written = read(SOURCES["claude-code"], [
    agent(text("Writing the example."), use("1", "Write", { content: mention })),
  ]);
  assert.deepEqual([written.calls, written.tools.size, written.lessons], [0, 0, []]);
  const patch = { type: "custom_tool_call", call_id: "2", name: "apply_patch", input: mention };
  assert.equal(read(SOURCES.codex, [{ type: "response_item", payload: patch }]).calls, 0);
});

test("only general words are kept", () => {
  assert.equal(phrase(search("send the invoice of Jane Doe to ACME"), NONE), "send invoice");
  assert.equal(
    phrase(search("order 12345 at /home/jane/x.csv, key sk-a1b2c3"), NONE),
    "order home csv key",
  );
  assert.equal(phrase(search("open zorkmid"), new Set(["zorkmid"])), "open zorkmid");
  assert.equal(phrase(search("ZORKMID"), NONE), "");
  // Names that look like other words.
  assert.equal(phrase(search("remind Mark Price of the order"), NONE), "remind order");
  assert.equal(phrase(search("send bill to carter, a walker"), NONE), "send bill");
  assert.equal(
    phrase(search("mark the price converting files"), NONE),
    "mark price converting files",
  );
  assert.equal(phrase(search("Mark Price Now"), NONE), "mark price now");
  assert.equal(
    phrase(search("open the Pull Request"), new Set(["pull", "request"])),
    "open pull request",
  );
  // Of what the agent says, the last sentence is about the call, and some words are about itself.
  const text = "Great! I found 3 bugs.\n\nNow let me try to close the ticket:\n";
  assert.equal(phrase(said(text), NONE), "close ticket");
  assert.equal(phrase(said("Let me try again."), NONE), "");
  // Arabic puts its article and prepositions right before an English word.
  assert.equal(phrase(said("هفحص الticket وبالreport"), NONE), "ticket report");
  const long = "read write list search open close create delete update send move copy rename";
  assert.equal(phrase(search(long), NONE).split(" ").length, 12);
  assert.equal(phrase(said(long), NONE), "read write list search open close");
});

test("the list of general words is in order, and has no names and nothing private", () => {
  const words = readFileSync(here("../data/words.txt"), "utf8").trim().split(/\s+/);
  assert.deepEqual(words, [...new Set(words)].sort());
  assert.ok(words.every((word) => /^[a-z]+$/.test(word)));
  const names =
    "ahmed anna apple baker berlin carter google istanbul jane john london maria mercedes";
  const own = "debt diagnosis divorced guilty illness medication pregnant religion salary wife";
  assert.deepEqual(
    `${names} ${own}`.split(" ").filter((word) => phrase(search(`find ${word}`), NONE) !== "find"),
    [],
  );
});

const session = (...lessons) => ({
  lessons: lessons.map(([tool, text]) => ({ tool, text, from: "search" })),
  tools: new Set(lessons.map(([tool]) => tool)),
});
const empty = { servers: {} };

test("a phrase counts once for each session, and the last ones are kept", () => {
  const bug = ["mcp__tickets__create_ticket", "report a bug"];
  const once = add(empty, [session(bug, bug), session(bug, ["mcp__tickets__constructor", "door"])]);
  assert.deepEqual(once, {
    tickets: { create_ticket: { "report bug": 2 }, constructor: { door: 1 } },
  });
  const words = readFileSync(here("../data/words.txt"), "utf8").trim().split(/\s+/).slice(0, 60);
  const many = words.map((word) => session(["mcp__tickets__create_ticket", `${word} page`]));
  const all = Object.keys(add({ servers: once }, [...many, session(bug)]).tickets.create_ticket);
  assert.equal(all.length, 50);
  assert.equal(all.at(-1), "report bug");
  assert.ok(!all.includes(`${words[0]} page`));
  // A tool that was only shown says which server it is. Words of the server's own names may stay.
  const shown = { lessons: [], tools: new Set(["mcp__zorkmid__list_grues", "Bash", "mcp__odd"]) };
  assert.deepEqual(add(empty, [shown]), { zorkmid: { list_grues: {} } });
  const own = session(["mcp__zorkmid__list_grues", "find zorkmid grue of Jane"]);
  assert.deepEqual(add(empty, [own]).zorkmid.list_grues, { "find zorkmid grue": 1 });
});

test("the phrases for a description say what it does not say", () => {
  const servers = {
    a: {
      create: { "report bug": 3, "create ticket": 9, "open support request": 1, "file bug": 1 },
      list: { "open overview": 2 },
    },
  };
  const pick = (description, phrases = servers.a.create) =>
    choose({ name: "create", description }, Object.entries(phrases), spread(servers));
  assert.deepEqual(pick("Creates a ticket."), ["report bug", "open support request", "file bug"]);
  assert.deepEqual(pick("Creates a ticket to report a bug."), ["open support request", "file bug"]);
  assert.deepEqual(pick("Create ticket, report bug, open support request, file"), []);
  // "open" is in the phrases of both tools, so it says less than "door".
  assert.deepEqual(pick("", { "open open": 1, door: 1 })[0], "door");
  assert.equal(pick("", { door: 1, page: 1, file: 1, image: 1 }).length, 3);
});

const listed = (...names) => names.map((name) => ({ name, description: "" }));

test("a server is recognized by the names of its tools", () => {
  const learned = {
    servers: {
      "plugin_x_dev-radius": { "list-spots": { "coffee shop": 1 }, search: { "find people": 1 } },
      notes: { search: { "find memo": 1 }, read: {} },
    },
  };
  const spots = taughtFor(learned, "DevRadius", listed("list_spots", "search", "a", "b", "c"));
  assert.deepEqual({ ...spots }, { list_spots: ["coffee shop"], search: ["find people"] });
  // Many servers have a tool called "search", so the name of the server has to be the same.
  assert.deepEqual({ ...taughtFor(learned, "", listed("search", "read")) }, {});
  assert.deepEqual(
    { ...taughtFor(learned, "my-notes", listed("search", "read")) },
    {
      search: ["find memo"],
    },
  );
  assert.deepEqual({ ...taughtFor(learned, "notes", listed("other")) }, {});
  // Most of what was learned is about tools that this server does not have.
  const other = { servers: { x: { a_b: { door: 1 }, c_d: {}, e_f: {} } } };
  assert.deepEqual({ ...taughtFor(other, "", listed("a_b")) }, {});
});

test("wrap puts learned words before the searches that it knows", () => {
  const names = ["git_status", "git_log", "git_diff", "git_add", "git_commit"];
  const servers = { git: { git_status: { "dirty folder": 2 }, git_log: {} } };
  const messages = [];
  const mistakes = {};
  const make = (own) => improver("", {}, own, (text) => messages.push(text), { servers, mistakes });
  const list = (improve) => {
    const tools = names.map((name) => ({ name, description: "Runs it." }));
    const line = improve(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools } }));
    return JSON.parse(line).result.tools;
  };
  const [status, log] = list(make({}));
  assert.match(status.description, /^Runs it\.\nFor example: dirty folder; which files/);
  assert.match(log.description, /^Runs it\.\nFor example: /);
  assert.deepEqual(messages, [
    "5 of 5 tools have examples (git), 1 of them words from your past sessions",
  ]);
  assert.equal(
    list(make({ git_status: ["my own"] }))[0].description,
    "Runs it.\nFor example: my own.",
  );
  assert.equal(list(make({ git_status: [] }))[0].description, "Runs it.");
});

let homes = 0;
/** An invented home folder with session files. */
function place(files) {
  const home = join(root, `home${++homes}`);
  for (const [name, entries] of Object.entries(files)) {
    const file = join(home, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${lines(entries).join("\n")}\n`);
  }
  mkdirSync(home, { recursive: true });
  const folders = ["TOOLCUE_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "PI_CODING_AGENT_DIR"];
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const name of folders) delete env[name];
  const learned = join(home, ".toolcue", "learned.json");
  const run = (...args) =>
    spawnSync(process.execPath, [CLI, "learn", ...args], { env, encoding: "utf8" });
  return { home, env, learned, run, words: () => JSON.parse(readFileSync(learned, "utf8")) };
}

const TASK = [
  agent(find("1", "report a bug")),
  user(result("1", [tool("mcp__tickets__create_ticket"), tool("mcp__tickets__close_ticket")])),
  agent(text("Filing the crash of Jane Doe."), use("2", "mcp__tickets__create_ticket")),
  user(result("2", "ok")),
];
const SESSIONS = ".claude/projects/-home-me-app";

test("toolcue learn keeps the words of all agents, and each session only once", () => {
  const { home, learned, run, words } = place({
    [`${SESSIONS}/1.jsonl`]: ["{ broken", "[]", ...TASK, `"${"x".repeat(1_000_001)}"`],
    [`${SESSIONS}/1/subagents/agent-2.jsonl`]: [
      agent(text("Resolving the request."), use("3", "mcp__tickets__close_ticket")),
    ],
    [`${SESSIONS}/notes.txt`]: TASK,
    ".codex/sessions/2026/12/20/rollout-1.jsonl": [
      {
        type: "response_item",
        payload: { type: "function_call", call_id: "4", name: "mcp__a__b" },
      },
    ],
  });
  // A session that was continued elsewhere has the old lines too.
  copyFileSync(join(home, SESSIONS, "1.jsonl"), join(home, SESSIONS, "2.jsonl"));
  const { status, stdout, stderr } = run();
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^Claude Code: 2 calls of MCP tools in 2 sessions, 1 tool search, 1 showed/);
  assert.match(stdout, /\nCodex: 1 call of MCP tools in 1 session\n/);
  assert.match(stdout, /\nWords for 2 tools of 1 server:\n {2}tickets: 2 tools\n/);
  assert.match(stdout, /~[\\/]\.toolcue[\\/]learned\.json/);
  const first = words();
  assert.deepEqual(first.servers, {
    tickets: {
      create_ticket: { "report bug": 1, "filing crash": 1 },
      close_ticket: { "resolving request": 1 },
    },
    a: { b: {} },
  });
  assert.equal(first.daily, false);
  if (process.platform !== "win32") assert.equal(statSync(learned).mode & 0o777, 0o600);

  assert.match(run().stdout, /^No new sessions of Claude Code, Codex or Pi\.\n\nWords for 2 tools/);
  assert.deepEqual(words().servers, first.servers);
  // The last of these lines are from the future, as if the agent wrote them after the reading began.
  const later = [
    agent(find("5", "report a bug")),
    user(result("5", [tool("mcp__tickets__create_ticket")])),
    agent(use("6", "mcp__tickets__create_ticket")),
  ];
  const next = [agent(text("Once more."), use("7", "mcp__tickets__create_ticket"))];
  const added = [...lines(later, 0), ...lines(next, -1)];
  appendFileSync(join(home, SESSIONS, "1.jsonl"), `${added.join("\n")}\n`);
  assert.match(
    run("--agent", "claude-code").stdout,
    /^Claude Code: 1 call of MCP tools in 1 session/,
  );
  assert.equal(words().servers.tickets.create_ticket["report bug"], 2);
});

const CREATE = "mcp__tickets__create_ticket";
/** A wrong call, what the server says to it, and the call that works then. */
const WRONG = { ticket: "TICKET-0001", type: { title: "Crash of Jane Doe" } };
const REFUSED = "body.type should be not present";
const RIGHT = { ticket: "TICKET-0001", title: "Crash of Jane Doe" };

/** The same in the files of each agent. */
const failing = {
  [SESSIONS]: (id) => [
    agent(use(`${id}a`, CREATE, WRONG)),
    user({ ...result(`${id}a`, `<e>${REFUSED}</e>`), is_error: true }),
    agent(use(`${id}b`, CREATE, RIGHT)),
    user(result(`${id}b`, "ok")),
  ],
  ".codex/sessions/2026/12/20": (id) => {
    const item = (payload) => ({ type: "response_item", payload });
    const event = (payload) => ({ type: "event_msg", payload });
    const call = (call_id, input) => {
      const own = { namespace: "mcp__tickets", name: "create_ticket" };
      return item({ type: "function_call", call_id, ...own, arguments: JSON.stringify(input) });
    };
    const output = (call_id, output) => item({ type: "function_call_output", call_id, output });
    const ended =
      id === "1"
        ? {
            type: "mcp_tool_call_end",
            call_id: "1a",
            result: { Ok: { content: [], isError: true } },
          }
        : { type: "item_completed", item: { type: "McpToolCall", id: `${id}a`, status: "failed" } };
    return [
      call(`${id}a`, WRONG),
      event(ended),
      output(`${id}a`, [{ type: "input_text", text: `<e>${REFUSED}</e>` }]),
      call(`${id}b`, RIGHT),
      event({ type: "item_completed", item: { type: "McpToolCall", id: `${id}b`, result: {} } }),
      output(`${id}b`, "ok"),
    ];
  },
  ".pi/agent/sessions/x": (id) => {
    const message = (own) => ({ type: "message", message: own });
    const call = (id, input) =>
      message({
        role: "assistant",
        content: [{ type: "toolCall", id, name: CREATE, arguments: input }],
      });
    const answer = (toolCallId, text, isError) =>
      message({ role: "toolResult", toolCallId, content: [{ type: "text", text }], isError });
    return [
      call(`${id}a`, WRONG),
      answer(`${id}a`, `<e>${REFUSED}</e>`, true),
      call(`${id}b`, RIGHT),
      answer(`${id}b`, "ok", false),
    ];
  },
};
const HINT = "give `title` as an argument of its own, not inside `type`";

test("toolcue learn finds calls that fail the same way, in the files of each agent", async () => {
  for (const [folder, make] of Object.entries(failing)) {
    const { env, run, words, learned } = place({
      [`${folder}/1.jsonl`]: make("1"),
      [`${folder}/2.jsonl`]: make("2"),
    });
    const { stdout } = run();
    const about = `Calls that failed the same way in several sessions, and what helps:\n  tickets, create_ticket: 2 calls in 2 sessions\n    ${HINT}\n`;
    assert.ok(stdout.includes(about), `${folder}: ${stdout}`);
    const last = new Date().toISOString().slice(0, 10);
    const known = { form: "type: an object", hint: HINT, calls: 2, sessions: 2, last };
    assert.deepEqual(words().mistakes, { tickets: { create_ticket: [known] } });
    assert.doesNotMatch(readFileSync(learned, "utf8"), /jane|doe|0001/i);
    const { tool, log } = await wrapped(env);
    assert.equal(tool.description, `Creates a ticket.\nLearned from calls that failed: ${HINT}.`);
    assert.match(log, /1 of 1 tools have hints from calls that failed/);
    // Old sessions count again each time, but only for this.
    assert.match(run().stdout, /^No new sessions of .+\.\n\nCalls that failed the same way/);
    assert.deepEqual(words().mistakes.tickets.create_ticket, [known]);
  }
});

test("a call whose answer is too long to read has worked", () => {
  const SHOT = "mcp__browser__take_screenshot";
  const make = (id) => [
    ...["a", "b", "c", "d", "e"].flatMap((at) => [
      agent(use(id + at, SHOT, {})),
      user(result(id + at, "ok")),
    ]),
    agent(use(`${id}f`, SHOT, { full: true })),
    user(result(`${id}f`, "x".repeat(1_000_001))),
    agent(use(`${id}g`, SHOT, { full: true })),
    user({ ...result(`${id}g`, "Unable to capture"), is_error: true }),
  ];
  const { stdout } = place({
    [`${SESSIONS}/1.jsonl`]: make("1"),
    [`${SESSIONS}/2.jsonl`]: make("2"),
  }).run();
  assert.match(stdout, /^Claude Code: 14 calls/);
  assert.doesNotMatch(stdout, /failed the same way/);
});

test("toolcue learn counts several searches", () => {
  const { run } = place({
    [`${SESSIONS}/1.jsonl`]: [
      agent(find("1", "report a bug"), find("2", "close a ticket")),
      user(result("1", []), result("2", [])),
    ],
  });
  assert.match(run().stdout, /, 2 tool searches, 0 showed/);
});

/** Permissions do not stop root, and Windows has none of this kind. */
const openToAll = process.platform === "win32" || process.getuid?.() === 0;

test("a learned file that cannot be read stays", { skip: openToAll }, () => {
  const { run, learned } = place({ [`${SESSIONS}/1.jsonl`]: TASK });
  run();
  const before = readFileSync(learned, "utf8");
  chmodSync(learned, 0o000);
  const { status, stderr } = run();
  chmodSync(learned, 0o600);
  assert.equal(status, 2);
  assert.match(stderr, /learned\.json cannot be read\. Delete it to start again\./);
  assert.equal(readFileSync(learned, "utf8"), before);
});

test("toolcue learn says so when there is nothing", () => {
  const { run, learned } = place({});
  assert.equal(run().stdout, "No new sessions of Claude Code, Codex or Pi.\n");
  assert.equal(run("--agent", "pi").stdout, "No new sessions of Pi.\n");
  assert.equal(existsSync(learned), false);
  const { status, stderr } = run("--agent", "cursor");
  assert.equal(status, 2);
  assert.match(stderr, /--agent is one of claude-code, codex, pi/);
  assert.equal(run("x").status, 2);
});

/** What `toolcue wrap` says in its log about the first tool of the server, and that tool. */
async function wrapped(env) {
  const child = spawn(process.execPath, [CLI, "wrap", "--", process.execPath, FAKE], { env });
  let out = "";
  let log = "";
  child.stderr.on("data", (part) => (log += part));
  child.stdout.on("data", (part) => {
    out += part;
    if (out.includes("\n")) child.stdin.end();
  });
  child.stdin.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })}\n`,
  );
  await new Promise((done) => child.once("close", done));
  return { log, tool: JSON.parse(out).result.tools[0] };
}

test("wrap uses what was learned, and starts also if the file is broken", async () => {
  const { env, learned, run } = place({ [`${SESSIONS}/1.jsonl`]: TASK });
  run();
  const { log, tool } = await wrapped(env);
  assert.equal(tool.description, "Creates a ticket.\nFor example: filing crash; report bug.");
  assert.match(log, /1 of 1 tools have examples, 1 of them words from your past sessions/);
  // People may change the file.
  const own = { tickets: { create_ticket: { "my words": 1, odd: "x" }, close_ticket: null }, x: 1 };
  writeFileSync(learned, JSON.stringify({ until: { "claude-code": "x", pi: 5 }, servers: own }));
  const changed = await wrapped(env);
  assert.equal(changed.tool.description, "Creates a ticket.\nFor example: my words.");
  assert.match(run().stdout, /^Claude Code: 1 call of MCP tools in 1 session/);
  writeFileSync(learned, "{");
  const broken = await wrapped(env);
  assert.equal(broken.tool.description, "Creates a ticket.");
  assert.match(broken.log, /learned\.json cannot be read: /);
});

test("--daily goes on with the one agent that was chosen", async () => {
  const { env, learned, run, words } = place({ [`${SESSIONS}/1.jsonl`]: TASK });
  run("--daily", "--agent", "codex");
  const yesterday = new Date(Date.now() - DAY - 1000).toISOString();
  writeFileSync(learned, JSON.stringify({ ...words(), until: { codex: yesterday } }));
  await wrapped(env);
  for (let tries = 0; tries < 100 && words().until.codex === yesterday; tries++) {
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.notEqual(words().until.codex, yesterday);
  assert.deepEqual([words().only, words().servers], ["codex", {}]);
});

test("with --daily, wrap learns again in the background after a day", async () => {
  const { home, env, learned, run, words } = place({ [`${SESSIONS}/1.jsonl`]: TASK });
  run("--daily");
  const first = words();
  assert.equal(first.daily, true);
  await wrapped(env);
  assert.deepEqual(words(), first);
  const yesterday = new Date(Date.now() - DAY - 1000).toISOString();
  writeFileSync(learned, JSON.stringify({ ...first, until: { "claude-code": yesterday } }));
  const file = join(home, SESSIONS, "2.jsonl");
  const last = agent(text("Resolving the request."), use("9", "mcp__tickets__close_ticket"));
  writeFileSync(file, `${lines([last], 0)}\n`);
  await Promise.all([wrapped(env), wrapped(env), wrapped(env)]);
  for (let tries = 0; tries < 100; tries++) {
    if (words().until["claude-code"] !== yesterday) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.deepEqual(words().servers.tickets.close_ticket, { "resolving request": 1 });
  assert.equal(words().daily, true);
  for (let tries = 0; tries < 100 && existsSync(`${learned}.busy`); tries++) {
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.equal(existsSync(`${learned}.busy`), false);
});
