import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { check, strangers } from "../dist/check/check.js";
import { list, VERSION } from "../dist/check/client.js";
import { definitions, publicTools } from "../dist/check/files.js";
import { SEARCHES } from "../dist/check/searches.js";

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const FAKE = here("../fixtures/server.js");
const folder = mkdtempSync(join(tmpdir(), "toolcue-"));
after(() => rmSync(folder, { recursive: true }));

const tool = (name, description, rest = {}) => ({
  server: "tickets",
  name,
  title: "",
  description,
  schema: { type: "object", properties: {} },
  instructions: "",
  ...rest,
});
const agent = (name) => SEARCHES.find((search) => search.name === name);

/** These see one name, so what was recorded had the server in it. */
const ONE_NAME = [
  "AI SDK",
  "FastMCP",
  "Haystack",
  "LangChain",
  "LiveKit Agents",
  "Mastra",
  "Pydantic AI",
  "Strands Agents",
  "TanStack AI",
];

test("each search finds what the original found", () => {
  const {
    tools: names,
    texts,
    found,
  } = JSON.parse(readFileSync(here("../fixtures/originals.json"), "utf8"));
  const known = new Map(publicTools().map((own) => [`${own.server}/${own.name}`, own]));
  assert.equal(Object.keys(found).length, SEARCHES.length);
  for (const [name, lists] of Object.entries(found)) {
    const { over, shows } = agent(name);
    const find = over(
      names.map((full) => {
        const own = known.get(full);
        if (!ONE_NAME.includes(name)) return own;
        const joined = `${own.server}_${own.name}`;
        const needsText = name === "Strands Agents" && own.description === "";
        return {
          ...own,
          server: "",
          name: joined,
          description: needsText ? joined : own.description,
        };
      }),
    );
    texts.forEach((text, at) => {
      const latin = !/[^\u0000-\u024f]/.test(text);
      if (!latin && ["Codex", "Ratel", "LibreChat"].includes(name)) return;
      assert.deepEqual(find(text).slice(0, shows), lists[at], `${name}: ${text}`);
    });
  }
});

test("zeroclaw counts whole words, their beginnings, and parts of words", () => {
  const find = agent("zeroclaw").over([
    tool("close", "Ends it.", { schema: { properties: { reason: {} } } }),
    tool("reopen", "Reasonable for closed things."),
    tool("other", "Nothing."),
  ]);
  assert.deepEqual(find("close"), [0, 1]);
  assert.deepEqual(find("the reason"), [0, 1]);
  assert.deepEqual(find("ason"), [0, 1]);
  assert.deepEqual(find("as"), []);
});

test("zeroclaw ends a word where Chinese meets other letters", () => {
  const find = agent("zeroclaw").over([
    tool("list", "Lists each milestone."),
    tool("find", "搜索笔记"),
  ]);
  assert.deepEqual(find("查询milestone"), [0]);
  // One character is left out next to other words, and searched when it is alone.
  assert.deepEqual(find("milestone搜"), [0]);
  assert.deepEqual(find("搜"), [1]);
});

test("nanobot looks for words in a row, pairs of Chinese characters, and its own names", () => {
  const find = agent("nanobot").over([
    tool("one", "Pull each request."),
    tool("two", "Lists the open and the closed pull request of a project."),
    tool("three", "搜索笔记"),
  ]);
  assert.deepEqual(find("pull request"), [1, 0]);
  assert.deepEqual(find("request pull"), [0, 1]);
  assert.deepEqual(find("查询笔记"), [2]);
  assert.deepEqual(find("mcp_tickets_two"), [1]);
});

test("nanobot reads what a reference outside of $defs names once more", () => {
  const Paper = { description: "invoice" };
  const find = agent("nanobot").over([
    tool("two", "Saves.", { schema: { properties: { a: Paper } } }),
    tool("one", "Saves.", {
      schema: { properties: { a: { $ref: "#/definitions/Paper" } }, definitions: { Paper } },
    }),
  ]);
  assert.deepEqual(find("invoice"), [1, 0]);
});

test("nanobot reads the part beside null in place of what stands around it", () => {
  const options = [{ type: "string", description: "invoice" }, { type: "null" }];
  const part = { anyOf: options, description: "receipt" };
  const find = agent("nanobot").over([
    tool("one", "Saves.", { schema: { properties: { a: part } } }),
    tool("two", "Saves.", { schema: { properties: { a: { description: "receipt" } } } }),
    // Only in parameters, items and $defs, not in one of several forms.
    tool("three", "Saves.", {
      schema: { properties: { a: { oneOf: [{ items: part }, { type: "string" }] } } },
    }),
  ]);
  assert.deepEqual(find("invoice"), [0, 2]);
  assert.deepEqual(find("receipt"), [1, 2]);
});

test("Codex does not split names, and Pi leaves out tools with odd parameters", () => {
  const event = tool("create_event", "Adds it to the calendar.");
  const odd = tool("move_event", "Moves an event.", { schema: { properties: { "to time": {} } } });
  assert.deepEqual(agent("Codex").over([event])("event"), []);
  assert.deepEqual(agent("Codex").over([event])("calendars"), [0]);
  assert.deepEqual(agent("Pi").over([event, odd])("event"), [0]);
});

test("Codex reads the title of a tool, but not the one in its annotations", () => {
  const finds = (own) =>
    agent("Codex").over(definitions("", { instructions: "", tools: [own] }))("invoices").length;
  assert.equal(finds({ name: "open", title: "Open invoices" }), 1);
  assert.equal(finds({ name: "open", annotations: { title: "Open invoices" } }), 0);
});

test("Codex and Pi read the instructions of the server, the others do not", () => {
  const own = tool("open", "Opens one.", { instructions: "Invoices of customers." });
  for (const { name, over, readsInstructions } of SEARCHES) {
    assert.equal(over([own])("invoices").length === 1, readsInstructions === true, name);
  }
});

test("the report says what the instructions of a server change", () => {
  const instructions = Array.from({ length: 300 }, (_, at) => `word${at}`).join(" ");
  const tools = ["create_ticket", "close_ticket", "assign_ticket"].map((name) =>
    tool(name, "For the tickets of the support team.", { instructions }),
  );
  const wanted = { create_ticket: ["create support ticket"], close_ticket: ["close ticket"] };
  const report = check(tools, wanted, publicTools());
  assert.equal(report.instructions.words, 300);
  assert.deepEqual(
    report.instructions.agents.map(({ name }) => name),
    ["Codex", "Pi"],
  );
  const bare = tools.map((own) => ({ ...own, instructions: "" }));
  const without = check(bare, wanted, publicTools());
  assert.equal(without.instructions, null);
  for (const { name, found, without: other } of report.instructions.agents) {
    const inReport = ({ agents }) => agents.find((own) => own.name === name).found;
    assert.deepEqual([found, other], [inReport(report), inReport(without)], name);
  }
});

test("the report says who finds a tool, and which words it lacks", () => {
  const tools = [
    tool("create_ticket", "Creates a ticket. For example: open a support request."),
    tool("close_ticket", "Closes a ticket."),
  ];
  const wanted = {
    create_ticket: ["creating tickets", "report the bugs", "Open a  support request"],
    "tickets/close_ticket": ["close ticket"],
  };
  const report = check(tools, wanted, strangers(tools, publicTools()));
  const [create, close] = report.tools;
  const [plain, bugs, given] = create.searches;
  assert.equal(report.among, 525);
  assert.equal(close.found, 1);
  assert.ok(plain.foundBy.includes("Codex") && !plain.foundBy.includes("AI SDK"));
  assert.deepEqual(bugs.foundBy, []);
  assert.match(bugs.instead, /\//);
  assert.equal(given.isExample, true);
  assert.equal(create.found, plain.foundBy.length / 36);
  assert.deepEqual(create.missingWords, ["report", "bugs"]);
  assert.equal(report.found, (plain.foundBy.length + 18) / 54);
});

test("a word with a capital inside is not missing", () => {
  const tools = [tool("open_issue", "Opens an issue on GitHub.")];
  const report = check(tools, { open_issue: ["github bug"] }, publicTools());
  assert.deepEqual(report.tools[0].missingWords, ["bug"]);
});

test("the report says what examples in the description change for the other searches", () => {
  const wanted = { create_ticket: ["report a bug", "bug report"], close_ticket: ["close ticket"] };
  const tools = [
    tool("create_ticket", "Creates a ticket. For example: Report  a bug."),
    tool("close_ticket", "Closes a ticket."),
  ];
  const report = check(tools, wanted, publicTools());
  const [create, close] = report.tools;
  assert.deepEqual(
    create.searches.map(({ isExample }) => isExample),
    [true, false],
  );
  assert.ok(create.found > 0.9 && create.withoutExamples < 0.3, JSON.stringify(create));
  assert.equal(close.withoutExamples, close.found);
  assert.equal(report.withoutExamples, (create.withoutExamples + close.found) / 2);
});

test("the report tries each search with the others as examples", () => {
  const tools = [tool("open", "Opens it."), tool("close", "Closes it."), tool("wait", "Waits.")];
  const wanted = {
    open: ["report a bug", "report the crash", "report a problem"],
    close: ["done with ticket", "ticket is done", "report a bug"],
    wait: ["wait"],
  };
  const { found, withExamples, agents } = check(tools, wanted, []);
  // Each word of the last three is in the examples, and "a bug" is right for two tools.
  assert.ok(found < 0.3 && withExamples > 0.9, `${found}, ${withExamples}`);
  assert.equal(agents.length, 18);
  for (const agent of agents) assert.ok(agent.withExamples >= agent.found, agent.name);
  assert.equal(check(tools, {}, []).withExamples, null);

  // A search does not count as found because another tool has the same one as an example.
  const same = { open: ["report bugs", "zq"], close: ["zq", "report bugs"] };
  assert.equal(check(tools, same, []).withExamples, 0);
});

test("a phrase within a sentence is not an example", () => {
  const examples = (description, text) =>
    check([tool("create_ticket", description)], { create_ticket: [text] }, []).tools[0].searches[0]
      .isExample;
  assert.equal(examples("Report a bug to the team.", "report a bug"), false);
  assert.equal(examples("Creates tickets.", "ticket"), false);
  for (const list of [
    "Use it to: report a bug, open a request",
    "Creates it.\n- report  a bug\n",
  ]) {
    assert.equal(examples(list, "Report a bug"), true);
  }
  assert.equal(examples("أمثلة: أبلغ عن خطأ، افتح تذكرة", "أبلغ عن خطأ"), true);
  assert.equal(examples("For example: what is (a+b)?", "what is (a+b)"), true);
});

test("one of several right tools is enough", () => {
  const tools = [tool("find_ticket", "Finds one."), tool("list_ticket", "Lists all.")];
  const wanted = { find_ticket: ["find ticket"], list_ticket: ["find ticket"] };
  assert.equal(check(tools, wanted, []).found, 1);
});

test("a search for a tool that is not there, or there twice, is an error", () => {
  const tools = [tool("open", "One."), tool("open", "Two.", { server: "doors" })];
  assert.throws(() => check(tools, { opne: ["x"] }, []), /"opne", and no server has this tool/);
  assert.throws(() => check(tools, { open: ["x"] }, []), /Write "tickets\/open" or "doors\/open"/);
  assert.equal(check(tools, { "doors/open": ["open"] }, []).tools[1].found, 1);
});

test("public servers that are being checked are left out", () => {
  const others = publicTools();
  const own = others.filter(({ server }) => server === "playwright");
  const copies = own.map((one) => ({ ...one, server: "browser", description: "Ours." }));
  assert.equal(strangers(copies, others).length, others.length - own.length);
  assert.equal(strangers([own[0]], others).length, others.length - 1);
});

for (const kind of ["plain", "chatty", "stateless"]) {
  test(`lists the tools of a local server (${kind})`, async () => {
    const found = await list({ command: process.execPath, args: [FAKE, kind] }, 20_000);
    assert.equal(found.name, "tickets");
    assert.equal(found.instructions, "Tickets of the support team.");
    assert.deepEqual(
      found.tools.map(({ name }) => name),
      ["create_ticket", "close_ticket"],
    );
  });
}

test("a local server gets only the variables that are meant for it", async () => {
  process.env.TOOLCUE_TEST_SECRET = "a secret";
  const server = { command: process.execPath, args: [FAKE, "environment"] };
  assert.equal((await list(server, 20_000)).instructions, "It sees nothing.");
  const env = { TOOLCUE_TEST_SECRET: "its own" };
  assert.equal((await list({ ...server, env }, 20_000)).instructions, "It sees its own.");
});

test("a local server that does not work is an error", async () => {
  const server = (kind) => ({ command: process.execPath, args: [FAKE, kind] });
  await assert.rejects(list(server("broken"), 20_000), /stopped with code 3. The token is missing/);
  const waited = /no answer within 1.5 seconds. Waiting for the database/;
  await assert.rejects(list(server("silent"), 1500), waited);
});

/** A server over HTTP. It answers `initialize` in a stream, or refuses it. */
async function remote(use, { token, stateless } = {}) {
  const calls = [];
  const http = createServer(async (request, response) => {
    let text = "";
    for await (const part of request) text += part;
    const { id, method, params } = text ? JSON.parse(text) : {};
    calls.push({ http: request.method, method, headers: request.headers, params });
    const answer = (body, status = 200) => {
      response.writeHead(status, { "content-type": "application/json", "mcp-session-id": "7" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id, ...body }));
    };
    if (token && request.headers.authorization !== token) return response.writeHead(401).end();
    if (id === undefined) return response.writeHead(202).end();
    if (method === "initialize" && stateless) {
      return answer({ error: { code: -32022, message: "Unsupported protocol version" } }, 400);
    }
    if (method === "initialize") {
      const result = { protocolVersion: "2025-06-18", serverInfo: { name: "remote" } };
      response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": "7" });
      response.write(
        `: hello\r\n\r\nevent: message\r\ndata: {"jsonrpc":"2.0","method":"note"}\r\n\r\n`,
      );
      const message = `data: ${JSON.stringify({ jsonrpc: "2.0", id, result })}\n\n`;
      response.write(message.slice(0, 20));
      return setTimeout(() => response.end(message.slice(20)), 20);
    }
    if (method === "server/discover") return answer({ result: { supportedVersions: [] } });
    answer({ result: { tools: [{ name: "open", description: "Opens it." }] } });
  });
  await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
  try {
    return await use(`http://127.0.0.1:${http.address().port}/mcp`, calls);
  } finally {
    http.close();
  }
}

test("lists the tools of a remote server, and ends the session", async () => {
  await remote(async (url, calls) => {
    const found = await list({ url }, 20_000);
    assert.equal(found.name, "remote");
    assert.equal(found.tools[0].name, "open");
    assert.deepEqual(
      calls.map((call) => call.method ?? call.http),
      ["initialize", "notifications/initialized", "tools/list", "DELETE"],
    );
    assert.equal(calls[2].headers["mcp-session-id"], "7");
    assert.equal(calls[2].headers["mcp-protocol-version"], "2025-06-18");
  });
});

test("lets go of a remote server that never comes to an end", async () => {
  const open = [];
  const http = createServer((request, response) => {
    if (request.method === "DELETE") return;
    response.writeHead(200, { "Content-Type": "text/event-stream", "Mcp-Session-Id": "a" });
    const timer = setInterval(() => response.write(":\n\n"), 20);
    open.push(new Promise((resolve) => response.on("close", () => resolve(clearInterval(timer)))));
  });
  await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${http.address().port}/mcp`;
  const late = new Promise((resolve) => setTimeout(resolve, 5_000, "still connected").unref());
  try {
    const gone = assert.rejects(list({ url }, 300), /no answer within 0\.3 seconds/);
    assert.equal(await Promise.race([gone.then(() => Promise.all(open)).then(() => "gone"), late]), "gone");
  } finally {
    http.closeAllConnections();
    http.close();
  }
});

test("speaks to a remote server without sessions", async () => {
  const use = async (url, calls) => {
    assert.equal((await list({ url }, 20_000)).tools.length, 1);
    const last = calls.find(({ method }) => method === "tools/list");
    assert.equal(last.headers["mcp-method"], "tools/list");
    assert.equal(last.headers["mcp-protocol-version"], "2026-07-28");
    assert.equal(last.params._meta["io.modelcontextprotocol/protocolVersion"], "2026-07-28");
  };
  await remote(use, { stateless: true });
});

test("a remote server that wants a token says so", async () => {
  const use = async (url) => {
    await assert.rejects(list({ url }, 20_000), /wants a sign-in \(401\)/);
    const headers = { Authorization: "Bearer 1" };
    assert.equal((await list({ url, headers }, 20_000)).tools.length, 1);
  };
  await remote(use, { token: "Bearer 1" });
  await assert.rejects(list({ url: "http://127.0.0.1:9/mcp" }, 20_000), /ECONNREFUSED|bad port/);
});

function run(...args) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [here("../dist/check/cli.js"), ...args],
    { encoding: "utf8", env: { ...process.env, KIND: "plain" } },
  );
  return { status, stdout, stderr };
}

function setup(content) {
  const file = join(folder, "toolcue.json");
  writeFileSync(file, `\uFEFF${JSON.stringify(content)}`);
  return file;
}

const TICKETS = { command: process.execPath, args: [FAKE, "${KIND}"] };

test("the command prints a prompt when there are no searches", () => {
  const { status, stdout } = run("check", "--", process.execPath, FAKE, "plain");
  assert.equal(status, 0);
  assert.match(stdout, /^tickets: 2 tools, among 525 tools of other servers\./);
  assert.match(stdout, /put its answer into toolcue\.json, next to the "mcpServers"/);
  assert.match(stdout, /6 searches for each tool/);
  assert.match(
    stdout,
    /\n- create_ticket: Creates a ticket\.\n- close_ticket: Closes a ticket\.\n/,
  );
});

test("the command checks the servers of a file", () => {
  const file = setup({
    mcpServers: { support: TICKETS, off: { command: "/no/such/program", disabled: true } },
    searches: { create_ticket: ["create ticket", "report a bug", "file an issue", "open request"] },
  });
  const { status, stdout, stderr } = run("check", file, "--min", "90");
  assert.equal(status, 1);
  assert.match(stderr, /% is less than 90%/);
  assert.match(
    stdout,
    /^create_ticket: \d+%\n {2}18 of 18 {2}create ticket\n {3}2 of 18 {2}report a bug {2}\(first: ppt\//,
  );
  assert.match(stdout, /Not in its definition: report, bug, file, issue, open, request/);
  assert.match(stdout, /By agent: /);
  assert.match(stdout, /18 agents and frameworks show the right tool \d+% of the time/);
  assert.match(stdout, /create_ticket: For example: file an issue; report a bug\./);
  assert.ok(stdout.includes(`see npx toolcue@${VERSION} --help`), stdout);
  assert.match(
    stdout,
    /\nWithout searches: close_ticket\. With --prompt, you get a prompt for them\./,
  );
  assert.match(
    run("check", file, "--prompt").stdout,
    /^An AI agent has .*\n\n- close_ticket: Closes a ticket\.\n$/,
  );
  assert.equal(run("check", file, "--min", "10").status, 0);

  const none = run("check", setup({ mcpServers: { support: TICKETS } }), "--min", "10");
  assert.equal(none.status, 2);
  assert.match(none.stderr, /without searches that count, --min says nothing/);
});

test("the command knows popular servers without a file", () => {
  const { status, stdout } = run("check", "--", process.execPath, FAKE, "git");
  assert.equal(status, 0);
  assert.match(stdout, /\nThe searches for 5 tools come with toolcue \(git\)\. Your own in a file/);
  assert.match(
    stdout,
    /If the descriptions had the other searches as examples, it would be \d+%\./,
  );
  assert.match(stdout, /By agent: .*Codex \d+% \(\d+%\)/);
  assert.equal(
    run("check", "--prompt", "--", process.execPath, FAKE, "git").stdout,
    "Every tool has searches.\n",
  );

  const support = { command: process.execPath, args: [FAKE, "git"], disabledTools: ["git_add"] };
  const mcpServers = { support: { ...support, instructions: "Short." } };
  const searches = { git_log: ["who did it"], "support/git_diff": [], git_add: ["stage it"] };
  const file = setup({ mcpServers, searches });
  const report = JSON.parse(run("check", file, "--json").stdout);
  const texts = Object.fromEntries(report.tools.map(({ name, searches }) => [name, searches]));
  assert.deepEqual(Object.keys(texts), ["git_commit", "git_diff", "git_log", "git_status"]);
  assert.deepEqual([texts.git_log.length, texts.git_diff.length], [1, 0]);
  assert.equal(texts.git_status.length, 6);
  assert.equal(report.instructions.words, 1);
});

test("the command does not count what the description gives away", () => {
  const tools = [{ name: "create_ticket", description: "Creates it. For example: report a bug." }];
  const all = run("check", setup({ tools, searches: { create_ticket: ["report a bug"] } }));
  assert.equal(all.status, 0);
  assert.match(all.stdout, /Every search is an example in the description: create_ticket\. Write/);
  const file = setup({ tools, searches: { create_ticket: ["report a bug", "bug report"] } });
  const { stdout } = run("check", file);
  assert.match(stdout, /^create_ticket: \d+% \(\d+% without the examples\)\n/);
  assert.match(stdout, /report a bug {2}\(an example in the description, does not count\)/);
  assert.match(stdout, /Without the examples in the descriptions, it would be \d+%\./);
});

test("the command gives JSON, also for tools without a server", () => {
  const tools = [{ name: "create_ticket", description: "Creates a ticket.", inputSchema: {} }];
  const file = setup({ tools, searches: { create_ticket: ["create ticket"] } });
  const { status, stdout } = run("check", file, "--alone", "--json");
  const report = JSON.parse(stdout);
  assert.equal(status, 0);
  assert.equal(report.found, 1);
  assert.equal(report.among, 0);
  assert.equal(report.tools[0].searches[0].foundBy.length, 18);
});

test("the command says when instructions hide the tools", () => {
  const tools = [
    { name: "create_issue", description: "Creates an issue." },
    { name: "list_issues", description: "Lists the issues." },
    { name: "search_files", description: "Searches the files." },
  ];
  const searches = {
    create_issue: ["create issue"],
    list_issues: ["list issues"],
    search_files: ["search files"],
  };
  const instructions = "Greet the customer before anything else happens. ".repeat(60);
  const text = run("check", setup({ server: "support", instructions, tools, searches })).stdout;
  assert.match(
    text,
    /\nThe server instructions have 420 words, .* by Codex 100% instead of 0% of the time/,
  );
  const short = { server: "support", instructions: "Hello.", tools, searches };
  assert.doesNotMatch(run("check", setup(short)).stdout, /instructions/);
});

test("the command explains what is wrong", () => {
  const says = (...args) => {
    const { status, stderr } = run(...args);
    assert.equal(status, 2);
    return stderr;
  };
  assert.match(says("check"), /name a file, a URL, or a command after --/);
  for (const wrong of ["chekc", "doctor"]) {
    assert.ok(says(wrong, "x.json").includes(`see npx toolcue@${VERSION} --help`), wrong);
  }
  assert.match(says("check", "x.json", "--mni", "3"), /--mni/);
  assert.match(says("check", "x.json", "--min", "high"), /--min is a number from 0 to 100/);
  assert.match(says("check", join(folder, "none.json")), /none\.json/);
  assert.match(says("check", setup({})), /no "mcpServers" and no "tools"/);
  assert.match(
    says("check", setup({ mcpServers: { a: {} } })),
    /"a" has no "command" and no "url"/,
  );
  assert.match(says("check", setup({ tools: [{}] })), /tool 1 has no name/);
  const odd = { mcpServers: { support: TICKETS }, searches: { create_ticket: "report" } };
  assert.match(says("check", setup(odd)), /"searches" is not an object with a list of texts/);
  assert.match(says("check", "--", process.execPath, FAKE, "broken"), /The token is missing/);
});

test("the command knows its version", () => {
  const { version } = JSON.parse(readFileSync(here("../package.json"), "utf8"));
  assert.equal(run("--version").stdout.trim(), version);
  const help = run("--help").stdout;
  assert.match(help, /toolcue check toolcue\.json/);
  assert.ok(help.includes(`npx -y toolcue@${version} wrap -- npx -y @sentry/mcp-server`), help);
  assert.ok(help.includes(`npx -y toolcue@${version} wrap /home/me/toolcue.json tickets`), help);
});
