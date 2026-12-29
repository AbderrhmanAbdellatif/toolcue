import assert from "node:assert/strict";
import { test } from "node:test";
import { lessons } from "toolcue";
import { search } from "toolcue/ai";
import { Shelf } from "../dist/kept.js";

const forecast = { name: "get_forecast", description: "查询指定城市的天气预报" };
const event = { name: "create_event", description: "Add an event to the calendar." };
const other = { name: "ping" };
const tools = [forecast, event, other];

test("ranks the tools that the AI SDK passes", () => {
  assert.deepEqual(search({ query: "schedule a calendar event", tools }), ["create_event"]);
  assert.deepEqual(search({ query: "查询天气", tools }), ["get_forecast"]);
  assert.equal(search({ query: "ping and create_event", tools }).length, 2);
  assert.deepEqual(search({ query: "quantum", tools }), []);
  assert.deepEqual(search({ query: "ping", tools: [] }), []);
});

test("each line of a search gets a tool", () => {
  const query = "weather, 天气预报\ncalendar event, schedule meeting\nping";
  assert.equal(search({ query, tools }).length, 3);
});

test("finds both tools in the case of github.com/vercel/ai/issues/21861", () => {
  const tools = [
    ["gmail_list_messages", "List recent Gmail messages with sender, subject, and received time."],
    ["gmail_list_drafts", "List Gmail drafts with subject and recipients."],
    ["gmail_list_labels", "List Gmail labels (system and user) with ids for filtering."],
    ["gmail_list_threads", "List Gmail conversation threads with snippet and message count."],
    ["linear_list_teams", "List the teams in the Linear workspace with their ids and keys."],
    ["gmail_get_message", "Read one Gmail message including its body and recipients."],
  ].map(([name, description]) => ({ name, description }));
  const found = search({ query: "gmail list messages", tools });
  assert.equal(found[0], "gmail_list_messages");
  assert.ok(found.slice(0, 5).includes("gmail_get_message"));
  assert.equal(found[5], "linear_list_teams");
});

test("sees every change of the tools", () => {
  for (let at = 0; at < 20; at++) {
    const changed = [event, { name: `tool_${at}`, description: "Plays music." }];
    assert.deepEqual(search({ query: "music", tools: changed }), [`tool_${at}`]);
    assert.deepEqual(search({ query: "music", tools }), []);
  }
});

test("keeps an index for each of many users, but not without end", () => {
  let made = 0;
  const shelf = new Shelf(() => made++);
  const listOf = (user, size) =>
    Array.from({ length: size }, (_, at) => ["", { name: `tool_${user}_${at}` }]);
  const search = (users, size) => {
    made = 0;
    for (let user = 0; user < users; user++) shelf.indexOf(listOf(user, size));
    return made;
  };
  assert.deepEqual([search(200, 3), search(200, 3)], [200, 0]);
  assert.equal(search(201, 3), 1);
  // The last eight are kept, however many tools they have.
  assert.deepEqual([search(8, 3_000), search(8, 3_000)], [8, 0]);
  assert.deepEqual([search(9, 3_000), search(9, 3_000)], [1, 9]);
  assert.equal(shelf.kept.length, 8);
});

const old = Number(process.versions.node.split(".")[0]) < 22;

test("an agent of the AI SDK finds a tool and calls it", { skip: old }, async () => {
  const { generateText, isStepCount, jsonSchema, tool, toolSearch } = await import("ai");
  const { MockLanguageModelV4 } = await import("ai/test");
  const answer = (content, unified) => ({
    content: [content],
    finishReason: { unified, raw: undefined },
    usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
    warnings: [],
  });
  const call = (toolName, input) =>
    answer(
      { type: "tool-call", toolCallId: toolName, toolName, input: JSON.stringify(input) },
      "tool-calls",
    );
  const model = new MockLanguageModelV4({
    doGenerate: [
      call("search", { query: "查询天气" }),
      call("get_forecast", { city: "上海" }),
      answer({ type: "text", text: "晴" }, "stop"),
    ],
  });
  const deferred = ({ description }, execute) =>
    tool({
      description,
      deferLoading: true,
      inputSchema: jsonSchema({ type: "object", properties: { city: { type: "string" } } }),
      execute,
    });
  const cities = [];
  const result = await generateText({
    model,
    tools: {
      search: toolSearch({ search }),
      get_forecast: deferred(forecast, async ({ city }) => cities.push(city)),
      create_event: deferred(event, async () => assert.fail("the wrong tool")),
    },
    stopWhen: isStepCount(5),
    prompt: "上海明天的天气怎么样？",
  });
  assert.equal(result.text, "晴");
  assert.deepEqual(lessons(result.responseMessages, "search"), [["查询天气", "get_forecast"]]);
  assert.deepEqual(cities, ["上海"]);
  assert.deepEqual(
    model.doGenerateCalls.map((options) => options.tools.map(({ name }) => name)),
    [["search"], ["search", "get_forecast"], ["search", "get_forecast"]],
  );
});
