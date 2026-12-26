import assert from "node:assert/strict";
import { test } from "node:test";
import { lessons } from "toolcue";
import { searchStrategy } from "toolcue/strands";

const own = (name, description, properties = {}, server) => ({
  name,
  description,
  toolSpec: { name, description, inputSchema: { type: "object", properties } },
  ...(server && { mcpClient: { serverVersion: { name: server, version: "1.0.0" } } }),
});
const forecast = own("get_forecast", "查询指定城市的天气预报");
const event = own("create_event", "Add an event.", { starts: { description: "Date and time." } });
const issues = own("list_issues", "Lists what is open.", {}, "github");
const offline = { ...own("ping", ""), mcpClient: { serverVersion: undefined } };
const tools = [forecast, event, issues, offline];

const names = async (query, from = tools, limit = 5) =>
  (await searchStrategy.search({ query, tools: from, limit })).map(({ name }) => name);

test("ranks the tools that Strands passes", async () => {
  assert.deepEqual(await names("add a calendar event"), ["create_event"]);
  assert.deepEqual(await names("查询天气"), ["get_forecast"]);
  assert.deepEqual(await names("which date?"), ["create_event"]);
  assert.deepEqual(await names("github"), ["list_issues"]);
  assert.deepEqual(await names("ping"), ["ping"]);
  assert.deepEqual(await names("quantum"), []);
  assert.deepEqual(await names("ping", []), []);
  assert.equal((await names("ping, create_event, list_issues", tools, 2)).length, 2);
});

test("each line of a search gets a tool", async () => {
  const query = "add event, schedule meeting\n天气 预报\nlist open issues";
  assert.equal((await names(query, tools, 3)).length, 3);
});

test("returns the very tools that it was given", async () => {
  const again = tools.map((tool) => ({ ...tool }));
  for (const from of [tools, again, tools]) {
    const [found] = await searchStrategy.search({ query: "create_event", tools: from, limit: 5 });
    assert.equal(found, from[1]);
  }
});

test("sees every change of the tools", async () => {
  const before = [forecast, own("create_event", "Add an event.")];
  for (const changed of [
    own("create_event", "Plays music."),
    own("create_event", "Add an event.", { volume: { description: "Of the music." } }),
    own("create_event", "Add an event.", {}, "music"),
  ]) {
    assert.deepEqual(await names("music", before), []);
    assert.deepEqual(await names("music", [forecast, changed]), ["create_event"]);
  }
  before[1].toolSpec.inputSchema.properties.volume = { description: "Of the music." };
  assert.deepEqual(await names("music", before), ["create_event"]);
});

const old = Number(process.versions.node.split(".")[0]) < 22;

test("an agent of Strands finds a tool and calls it", { skip: old }, async () => {
  const { Agent, Model, tool } = await import("@strands-agents/sdk");
  const { Offload } = await import("@strands-agents/sdk/context-manager");

  /** Answers with the given steps, a tool call or a text each, and notes the tools it was sent. */
  class Scripted extends Model {
    seen = [];
    constructor(steps) {
      super();
      this.steps = steps;
    }
    updateConfig() {}
    getConfig() {
      return { modelId: "scripted", contextWindowLimit: 200_000 };
    }
    async *stream(_messages, { toolSpecs }) {
      const [name, value] = this.steps[this.seen.length];
      this.seen.push(JSON.stringify(toolSpecs));
      yield { type: "modelMessageStartEvent", role: "assistant" };
      if (name) {
        const start = { type: "toolUseStart", name, toolUseId: name };
        const delta = { type: "toolUseInputDelta", input: JSON.stringify(value) };
        yield { type: "modelContentBlockStartEvent", start };
        yield { type: "modelContentBlockDeltaEvent", delta };
      } else {
        yield { type: "modelContentBlockStartEvent" };
        yield { type: "modelContentBlockDeltaEvent", delta: { type: "textDelta", text: value } };
      }
      yield { type: "modelContentBlockStopEvent" };
      yield { type: "modelMessageStopEvent", stopReason: name ? "toolUse" : "endTurn" };
    }
  }

  const cities = [];
  const inputSchema = { type: "object", properties: { city: { type: "string" } } };
  const deferred = ({ name, description }, callback) =>
    tool({ name, description, inputSchema, callback });
  const model = new Scripted([
    ["search_tools", { query: "查询天气" }],
    ["get_forecast", { city: "上海" }],
    [undefined, "晴"],
  ]);
  const agent = new Agent({
    model,
    printer: false,
    tools: [
      deferred(forecast, ({ city }) => String(cities.push(city))),
      deferred(event, () => assert.fail("the wrong tool")),
    ],
    contextManager: {
      strategies: [
        Offload.defer("toolSpecs", { search: "client", searchStrategy }).when({ toolCount: 2 }),
      ],
    },
  });
  const result = await agent.invoke("上海明天的天气怎么样？");

  assert.equal(String(result), "晴");
  const pairs = [["查询天气", "get_forecast"]];
  assert.deepEqual(lessons(agent.messages, "search_tools"), pairs);
  assert.deepEqual(lessons(JSON.parse(JSON.stringify(agent.messages)), "search_tools"), pairs);
  assert.deepEqual(cities, ["上海"]);
  assert.equal(new Set(model.seen).size, 1, "the tools change, and the prompt cache misses");
});
