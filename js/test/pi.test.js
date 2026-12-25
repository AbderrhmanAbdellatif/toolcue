import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import toolcue from "toolcue/pi";

const github = { name: "mcp__github", description: "Issues and code of our team" };
const own = (name, description, properties = {}, rest = {}) => ({
  name,
  description,
  parameters: { type: "object", properties },
  exposure: "deferred",
  ...rest,
});
const tools = [
  own("read", "Read a file.", {}, { exposure: "direct" }),
  own("secret", "Read a password.", {}, { exposure: "hidden" }),
  own("get_forecast", "查询指定城市的天气预报"),
  own("create_event", "Add an event.\nMore about it.", { starts: { description: "Date." } }),
  own("mcp__github__list", "Lists what is open.", {}, { exposure: "codemode", namespace: github }),
  own("mcp__github__addNote", "Writes a note.", {}, { namespace: github }),
];

/** The part of Pi that toolcue uses, in a session with these tools. */
function session(tools) {
  const pi = {
    active: ["read", "tool_search"],
    getAllTools: () => tools,
    getActiveTools: () => [...pi.active],
    setActiveTools: (names) => (pi.active = names),
    registerTool: (tool) => (pi.tool = tool),
    async search(query, limit) {
      const { content, details } = await pi.tool.execute("1", { query, limit });
      return { text: content[0].text, loaded: details.loaded };
    },
  };
  toolcue(pi);
  return pi;
}

const found = async (query, from = tools) => (await session(from).search(query)).loaded;

test("finds the tools that Pi does not show to the model", async () => {
  assert.deepEqual(await found("which date?"), ["create_event"]);
  assert.deepEqual(await found("查询天气"), ["get_forecast"]);
  assert.deepEqual(await found("what is open?"), ["mcp__github__list"]);
  assert.deepEqual(await found("ping", [own("ping")]), ["ping"]);
  assert.deepEqual(await found("read a password from a file"), []);
  assert.deepEqual(await found(""), []);
  assert.deepEqual(await found("event", []), []);
});

test("each line of a search gets a tool", async () => {
  const { search, tool } = session(tools);
  assert.match(tool.parameters.properties.query.description, /each on its own line/);
  const { loaded } = await search("add calendar event, schedule meeting\n天气 预报\nadd note", 3);
  assert.deepEqual(loaded.sort(), ["create_event", "get_forecast", "mcp__github__addNote"]);
});

test("knows the server of a tool, its own name and its full name", async () => {
  const names = ["mcp__github__addNote", "mcp__github__list"];
  assert.deepEqual((await found("code of the team")).sort(), names);
  for (const name of ["mcp__github__addNote", "add_note", "github.addNote"]) {
    assert.equal((await found(name))[0], "mcp__github__addNote", name);
  }
  const lists = await found("list", [own("list", "One."), ...tools, own("mcp__gitlab__list", "")]);
  assert.equal(lists.length, 3);
});

test("loads the tools and tells the model", async () => {
  const pi = session(tools);
  const { text } = await pi.search("add an event", 1);
  assert.equal(text, "Loaded for your next call:\n- create_event: Add an event.");
  assert.deepEqual(pi.active, ["read", "tool_search", "create_event"]);
  assert.deepEqual((await pi.search("add an event or a note")).loaded, ["mcp__github__addNote"]);

  const before = pi.active;
  assert.match((await pi.search("quantum")).text, /^No other tool/);
  assert.equal(pi.active, before);
});

test("loads the tools that give the ids", async () => {
  const chat = { name: "mcp__chat" };
  const asks = (id) => ({ parameters: { properties: { [id]: {} }, required: [id] } });
  const pi = session([
    own("mcp__chat__send", "Send a message.", {}, { ...asks("channel_id"), namespace: chat }),
    own("mcp__chat__list_channels", "All rooms.", {}, { ...asks("team_id"), namespace: chat }),
    own("mcp__chat__list_teams", "All groups.", {}, { namespace: chat }),
    own("list_channels", "Of a television."),
  ]);
  const { text, loaded } = await pi.search("send a message");
  assert.equal(
    text,
    "Loaded for your next call:\n- mcp__chat__send: Send a message." +
      "\n- mcp__chat__list_channels (gives channel_id): All rooms." +
      "\n- mcp__chat__list_teams (gives team_id): All groups.",
  );
  assert.deepEqual(pi.active, ["read", "tool_search", ...loaded]);

  pi.active = ["mcp__chat__list_channels"];
  assert.deepEqual((await pi.search("send a message")).loaded, [
    "mcp__chat__send",
    "mcp__chat__list_teams",
  ]);
});

test("never loads a tool that a model API refuses", async () => {
  const bad = { filter: { type: "array", items: { properties: { $search: {} } } } };
  const worse = { default: { properties: { "a b": {} } } };
  const good = { enum: {}, mode: { default: { properties: { $a: 1 } } } };
  const from = Object.entries({ bad, worse, good }).map(([name, own_]) =>
    own(name, "Event.", own_),
  );
  assert.deepEqual(await found("event", from), ["good"]);
});

test("is off until Pi needs it", () => {
  const { tool } = session(tools);
  assert.equal(tool.defaultActive, false);
  assert.equal(tool.reachesTools(), "all");
  assert.equal(tool.exposure, "model-only");
});

const pi = fileURLToPath(new URL("../node_modules/.bin/pi", import.meta.url));

const WEATHER = `
import { createInterface } from "node:readline";
const none = { type: "object", properties: {} };
const city = { ...none, properties: { city_id: { type: "string" } }, required: ["city_id"] };
const answers = {
  initialize: ({ protocolVersion }) => ({
    protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "weather", version: "1" },
  }),
  "tools/list": () => ({
    tools: [
      { name: "get_forecast", description: "查询指定城市的天气预报", inputSchema: city },
      { name: "list_cities", description: "All cities.", inputSchema: none },
      { name: "remove_city", description: "Remove a city.", inputSchema: city },
    ],
  }),
  "tools/call": ({ name, arguments: { city_id } }) => ({
    content: [{ type: "text", text: name === "list_cities" ? "SHA 上海" : city_id + "：晴" }],
  }),
};
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  const result = answers[method]?.(params) ?? {};
  if (id !== undefined) console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
}`;

test("Pi finds tools of an MCP server and calls them", { skip: !existsSync(pi) }, async () => {
  const steps = [
    { name: "tool_search", arguments: '{"query":"查询天气"}' },
    { name: "mcp__weather__list_cities", arguments: "{}" },
    { name: "mcp__weather__get_forecast", arguments: '{"city_id":"SHA"}' },
  ];
  const sent = [];
  /** A model that makes these calls and then answers. */
  const model = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const call = steps[sent.push(JSON.parse(body)) - 1];
    const delta = call
      ? { tool_calls: [{ index: 0, id: call.name, type: "function", function: call }] }
      : { content: "晴" };
    response.setHeader("content-type", "text/event-stream");
    for (const choice of [{ delta }, { delta: {}, finish_reason: call ? "tool_calls" : "stop" }]) {
      response.write(`data: ${JSON.stringify({ choices: [{ index: 0, ...choice }] })}\n\n`);
    }
    response.end("data: [DONE]\n\n");
  });
  await new Promise((listening) => model.listen(0, "127.0.0.1", listening));

  const folder = mkdtempSync(join(tmpdir(), "toolcue-pi-"));
  const write = (name, content) => writeFileSync(join(folder, name), JSON.stringify(content));
  const baseUrl = `http://127.0.0.1:${model.address().port}/v1`;
  const local = { baseUrl, api: "openai-completions", apiKey: "-", models: [{ id: "steps" }] };
  const weather = { command: process.execPath, args: ["weather.mjs"], exposure: "deferred" };
  write("models.json", { providers: { local } });
  write("mcp.json", { mcpServers: { weather } });
  writeFileSync(join(folder, "weather.mjs"), WEATHER);

  const extension = fileURLToPath(new URL("..", import.meta.url));
  const flags = ["--model", "local/steps", "--no-session", "--extension", extension];
  const run = spawn(process.execPath, [pi, ...flags, "-p", "上海明天的天气怎么样？"], {
    cwd: folder,
    env: { ...process.env, HOME: folder, PI_CODING_AGENT_DIR: folder, PI_OFFLINE: "1" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  let printed = "";
  for await (const part of run.stdout) printed += part;
  model.close();
  rmSync(folder, { recursive: true, force: true });

  assert.equal(printed.trim(), "晴");
  const names = sent.map(({ tools }) => tools.map((tool) => tool.function.name));
  const weatherTools = names.map((all) => all.filter((name) => name.startsWith("mcp__weather__")));
  assert.ok(names[0].includes("tool_search"));
  assert.deepEqual(weatherTools[0], []);
  assert.deepEqual(weatherTools[1], ["mcp__weather__get_forecast", "mcp__weather__list_cities"]);
  assert.match(JSON.stringify(sent[1].messages.at(-1)), /list_cities \(gives city_id\)/);
  assert.match(JSON.stringify(sent[3].messages.at(-1)), /SHA：晴/);
});
