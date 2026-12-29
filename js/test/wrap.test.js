import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { withExamples, withHints, withPlainNames } from "../dist/check/better.js";
import { list, VERSION } from "../dist/check/client.js";
import { publicTools } from "../dist/check/files.js";
import { known } from "../dist/check/known.js";
import { hasPlainParameters } from "../dist/check/searches.js";
import { improver } from "../dist/check/wrap.js";

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const CLI = here("../dist/check/cli.js");
const FAKE = here("../fixtures/server.js");
const FOLDER = new URL("../data/searches/", import.meta.url);
const folder = mkdtempSync(join(tmpdir(), "toolcue-"));
after(() => rmSync(folder, { recursive: true }));
// Nothing that was learned on this computer may change the tests.
process.env.TOOLCUE_HOME = folder;

const answer = (result) => JSON.stringify({ jsonrpc: "2.0", id: 1, result });
const tools = (...names) => names.map((name) => ({ name, description: `Does ${name}.` }));
const improved = (improve, result) => JSON.parse(improve(answer(result))).result;

test("examples come after the first paragraph, and only once", () => {
  assert.equal(withExamples("Opens it.", ["a", "b c "]), "Opens it.\nFor example: a; b c.");
  assert.equal(withExamples("", ["a"]), "For example: a.");
  assert.equal(withExamples("Opens it.\n", []), "Opens it.\n");
  assert.equal(
    withExamples("Opens it.\n \nArguments: none", ["open door"]),
    "Opens it.\nFor example: open door.\n \nArguments: none",
  );
  assert.equal(
    withExamples("For example: Open Door.", ["open door", "x"]),
    "For example: Open Door.\nFor example: x.",
  );
});

test("a description stays short enough for every provider", () => {
  const text = "x".repeat(1000);
  assert.equal(withExamples(text, ["open", "door"]), `${text}\nFor example: open.`);
  assert.equal(withExamples(text, ["more than fits here"]), text);
  const long = "x".repeat(1025);
  assert.equal(withExamples(long, ["open"]), `${long}\nFor example: open.`);
  const start = "Learned from calls that failed:";
  const room = "x".repeat(1024 - `\n${start} always give \`id\`.`.length);
  const hints = ["always give `id`", "never give `a` and `b` together"];
  assert.equal(withHints(room, hints), `${room}\n${start} always give \`id\`.`);
  assert.equal(withHints(`${room}x`, hints), `${room}x`);
});

test("parameters with odd names move into the description of their schema", () => {
  const meta = { type: "string", enum: ["$x"] };
  const schema = {
    type: "object",
    properties: {
      stage: {
        type: "object",
        description: "A stage.",
        properties: { $meta: meta, limit: { type: "number" } },
        required: ["$meta", "limit"],
        additionalProperties: false,
      },
      example: { type: "object", default: { "an odd key": 1 } },
    },
    additionalProperties: false,
  };
  assert.equal(hasPlainParameters(schema), false);
  const better = withPlainNames(schema);
  assert.equal(hasPlainParameters(better), true);
  assert.deepEqual(better.properties.stage, {
    type: "object",
    description: `A stage. It also takes these, as JSON Schema: "$meta": ${JSON.stringify(meta)}`,
    properties: { limit: { type: "number" } },
    required: ["limit"],
  });
  assert.deepEqual(better.properties.example, schema.properties.example);
  assert.equal(better.additionalProperties, false);
  assert.deepEqual(withPlainNames({ properties: { "a b": {} }, required: ["a b"] }), {
    properties: {},
    description: 'It also takes these, as JSON Schema: "a b": {}',
  });
});

test("only the list of tools and the instructions change", () => {
  const said = [];
  const improve = improver(
    "support",
    { instructions: "Short.", disabledTools: ["drop"] },
    { open: ["open ticket"], "support/close": ["ticket is done"] },
    (text) => said.push(text),
  );
  const [open, close, ...rest] = improved(improve, {
    tools: [...tools("open", "close", "drop"), { title: "Without a name" }],
    nextCursor: "2",
  }).tools;
  assert.equal(open.description, "Does open.\nFor example: open ticket.");
  assert.equal(close.description, "Does close.\nFor example: ticket is done.");
  assert.deepEqual([Object.keys(open), rest], [["name", "description"], []]);
  assert.deepEqual(said, ["2 of 2 tools have examples"]);
  const odd = { tools: [{ name: "open", description: null }, { name: "help" }] };
  assert.deepEqual(improved(improve, odd).tools, [
    { name: "open", description: "For example: open ticket." },
    { name: "help" },
  ]);
  assert.equal(improved(improve, { tools: [], nextCursor: "2" }).nextCursor, "2");

  const hello = { capabilities: { tools: {} }, instructions: "Long.", serverInfo: { name: "x" } };
  assert.deepEqual(improved(improve, hello), { ...hello, instructions: "Short." });
  const [first, second] = JSON.parse(improve(`[${answer({ tools: tools("open") })},{"id":2}]`));
  assert.match(first.result.tools[0].description, /open ticket/);
  assert.deepEqual(second, { id: 2 });

  for (const line of [
    answer({ content: [{ type: "text", text: '{"tools": []}' }] }),
    answer({ content: [], structuredContent: { tools: [{ name: "open" }] } }),
    '{"jsonrpc": "2.0", "id": 1, "method": "sampling/createMessage", "params": {"tools": []}}',
    'Loading "tools" ...',
    "",
  ]) {
    assert.equal(improve(line), line);
  }
});

test("a server without examples is told how to write them", () => {
  const said = [];
  const improve = improver("support", {}, {}, (text) => said.push(text));
  improved(improve, { tools: tools("open") });
  assert.deepEqual(said, [
    `there are no examples for these tools. "npx toolcue@${VERSION} learn" takes words from your past sessions, and "npx toolcue@${VERSION} check" helps to write some`,
  ]);
});

test("a server is known by its tools", () => {
  const names = ["git_status", "git_log", "git_diff", "git_add", "git_commit"];
  assert.equal(known("", names).server, "git");
  assert.equal(known("", [...names, "a", "b", "c", "d", "e"]).server, "git");
  assert.equal(known("", [...names, "a", "b", "c", "d", "e", "f"]), undefined);
  assert.equal(known("", names.slice(1)), undefined);
  // Many servers have these two.
  assert.equal(known("", ["search", "fetch"]), undefined);
  assert.equal(known("", ["fetch"]), undefined);
  assert.equal(known("mcp-fetch", ["fetch"]).server, "fetch");
  assert.equal(known("mcp-fetch", ["constructor"]), undefined);
});

test("a server that lists its tools in pages is known by all of them", () => {
  const improve = improver("x", {}, {});
  const page = (...names) => improved(improve, { tools: tools(...names) }).tools;
  page("git_status", "git_log", "git_diff", "git_add", "git_commit");
  // Too few to know a server by, and a name that every object has.
  const [show, odd] = page("git_show", "constructor");
  assert.match(show.description, /For example: /);
  assert.equal(odd.description, "Does constructor.");
});

test("a popular server says which of its calls always fail", () => {
  const said = [];
  const improve = improver("x", {}, {}, (text) => said.push(text));
  const names = ["read_text_file", "write_file", "edit_file", "list_directory", "move_file"];
  const [read, write] = improved(improve, { tools: tools(...names) }).tools;
  const hint = "Learned from calls that failed: never give `head` and `tail` together.";
  assert.ok(read.description.startsWith(`Does read_text_file.\n${hint}\nFor example: `));
  assert.match(write.description, /^Does write_file\.\nFor example: /);
  assert.deepEqual(said, [
    "5 of 5 tools have examples (filesystem). 1 of 5 tools have hints from calls that failed",
  ]);
});

test("own searches take the place of those of a known server", () => {
  const improve = improver("x", {}, { git_log: ["mine"], git_add: [] });
  const names = ["git_status", "git_log", "git_diff", "git_add", "git_commit"];
  const [status, log, , add] = improved(improve, { tools: tools(...names) }).tools;
  assert.match(status.description, /^Does git_status\.\nFor example: .*uncommitted changes/);
  assert.equal(log.description, "Does git_log.\nFor example: mine.");
  assert.equal(add.description, "Does git_add.");
});

test("the searches of known servers are short, plain and for one tool each", () => {
  const files = readdirSync(FOLDER).filter((file) => file.endsWith(".json"));
  assert.ok(files.length >= 88);
  for (const file of files) {
    const content = JSON.parse(readFileSync(new URL(file, FOLDER), "utf8"));
    const { about, mcpServers = {}, searches, hints = {} } = content;
    const server = file.replace(".json", "");
    assert.match(server, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.match(about, /^https:\/\//, file);
    assert.ok(Object.keys(mcpServers).length <= 1, file);
    assert.equal(known(server, Object.keys(searches)).server, server);
    for (const [name, texts] of Object.entries(searches)) {
      assert.ok(texts.length >= 2 && texts.length <= 8, `${file}: ${name}`);
      assert.equal(new Set(texts).size, texts.length, `${file}: ${name}`);
      // What stands in a description must not be able to tell a model what to do.
      for (const text of texts) assert.match(text, /^[\p{L}\p{N} .,'’&/()@%+-]{2,60}$/u, file);
    }
    for (const [name, forms] of Object.entries(hints)) {
      assert.ok(Object.hasOwn(searches, name), `${file}: ${name}`);
      for (const [form, hint] of Object.entries(forms)) {
        assert.match(form, /^(without )?[\w.[\]]+(: [\w ]+| \+ \w+)?$/, `${file}: ${name}`);
        // It says how to give arguments, and nothing else.
        assert.match(hint, /^(always|give|never|use) [\w ,.`[\]]{2,160}$/, `${file}: ${name}`);
      }
    }
  }
});

test("all public servers of the check are known", () => {
  const tools = publicTools();
  for (const server of new Set(tools.map(({ server }) => server))) {
    const names = tools.filter((tool) => tool.server === server).map(({ name }) => name);
    const found = known(server, names);
    assert.deepEqual(
      names.filter((name) => !(name in (found?.searches ?? {}))),
      [],
      server,
    );
  }
});

const wrapped = (...args) => ({ command: process.execPath, args: [CLI, "wrap", ...args] });
const behind = (kind) => wrapped("--", process.execPath, FAKE, kind);

test("a popular server gets examples without a file", async () => {
  const { name, tools, instructions } = await list(behind("git"), 20_000);
  assert.deepEqual([name, instructions], ["tickets", "Tickets of the support team."]);
  assert.equal(tools.length, 5);
  for (const { description } of tools) assert.match(description, /^Runs it\.\nFor example: /);
});

test("a server from a file gets the examples and the instructions of the file", async () => {
  const file = join(folder, "toolcue.json");
  const server = (kind) => ({
    command: process.execPath,
    args: [FAKE, kind],
    instructions: "Tickets.",
    disabledTools: ["close_ticket"],
  });
  const mcpServers = { chatty: server("chatty"), stateless: server("stateless") };
  const searches = { create_ticket: ["report a bug"] };
  writeFileSync(file, JSON.stringify({ mcpServers, searches }));
  for (const kind of ["chatty", "stateless"]) {
    const { tools, instructions } = await list(wrapped(file, kind), 20_000);
    assert.equal(instructions, "Tickets.");
    assert.deepEqual(
      tools.map(({ description }) => description),
      ["Creates a ticket.\nFor example: report a bug."],
    );
  }
  const says = (...args) => spawnSync(process.execPath, [CLI, "wrap", ...args]).stderr.toString();
  assert.match(says(file), /name one of the servers in .*toolcue\.json: chatty, stateless/);
  assert.match(says(file, "other"), /name one of the servers/);
  assert.match(says(), /wrap needs either a command after --, or a file/);
  assert.match(says(file, "--", "node"), /wrap needs either/);
  writeFileSync(file, JSON.stringify({ mcpServers: { far: { url: "https://example.com" } } }));
  assert.match(says(file), /"far" has no "command"\. For a URL, "npx -y mcp-remote URL"/);
});

/** Talks to a server line by line. */
function talk({ command, args }, env = {}) {
  const child = spawn(command, args, { env: { ...process.env, ...env } });
  let text = "";
  let waiting = () => {};
  child.stdout.setEncoding("utf8").on("data", (part) => {
    text += part;
    waiting();
  });
  const heard = async (count) => {
    while (text.split("\n").length <= count) await new Promise((resolve) => (waiting = resolve));
    return text.split("\n").slice(0, count);
  };
  const say = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const end = new Promise((resolve) => child.once("close", resolve));
  return { child, say, heard, end };
}

test("everything else passes as it is, also many large messages", async () => {
  const COUNT = 40;
  const text = "ü€😀\u2028".repeat(20_000);
  const requests = Array.from({ length: COUNT }, (_, id) => ({
    id,
    method: "tools/call",
    params: { name: "open", text: `${id}${text}` },
  }));
  const both = [behind("plain"), { command: process.execPath, args: [FAKE, "plain"] }].map(
    async (server) => {
      const { child, say, heard, end } = talk(server);
      for (const request of requests) say(request);
      const lines = await heard(COUNT);
      child.stdin.end();
      assert.equal(await end, 0);
      return lines.map((line) => line.replace(/"pid":\d+/, ""));
    },
  );
  const [through, direct] = await Promise.all(both);
  assert.ok(through.every((line, at) => line === direct[at]));
  assert.ok(through[0].includes("\u2028"));
});

test("the server gets the variables, and its exit code is that of the command", async () => {
  const { child, say, heard, end } = talk(behind("environment"), {
    TOOLCUE_TEST_SECRET: "what the client gave",
  });
  say({ id: 1, method: "initialize", params: {} });
  assert.match((await heard(1))[0], /It sees what the client gave\./);
  child.stdin.end();
  assert.equal(await end, 0);

  const broken = spawnSync(process.execPath, behind("broken").args, { encoding: "utf8" });
  assert.equal(broken.status, 3);
  assert.match(broken.stderr, /The token is missing/);
  const missing = spawnSync(process.execPath, [CLI, "wrap", "--", "/no/such/program"], {
    encoding: "utf8",
  });
  assert.notEqual(missing.status, 0);
  if (process.platform !== "win32") assert.match(missing.stderr, /^toolcue: spawn .* ENOENT\n$/);
});

test("arguments reach the server as they are", () => {
  const odd = ["C:\\My Files\\", "\\\\host\\a b\\", 'say "hi" & more', 'a\\"b', "", "a(b)^c|d<e>f"];
  const args = [...behind("argv").args, ...odd];
  const { stdout } = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.deepEqual(JSON.parse(stdout), odd);
});

test("a signal ends the server too", { skip: process.platform === "win32" }, async () => {
  const { child, say, heard, end } = talk(behind("plain"));
  say({ id: 1, method: "tools/call", params: {} });
  const { pid } = JSON.parse((await heard(1))[0]).result;
  child.kill("SIGTERM");
  await end;
  assert.throws(() => process.kill(pid, 0), /ESRCH/);
});
