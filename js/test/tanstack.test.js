import assert from "node:assert/strict";
import { test } from "node:test";
import { chat } from "@tanstack/ai";
import { HOW_TO_SEARCH, lessons } from "toolcue";
import { toolSearch } from "toolcue/tanstack";

const own = (name, description, properties = {}) => ({
  name,
  description,
  inputSchema: { type: "object", properties },
  execute: () => `${name} ran`,
});
const event = own("create_event", "Add an event.", { starts: { description: "Date and time." } });
const forecast = own("get_forecast", "查询指定城市的天气预报");
const issues = own("list_issues", "Lists what is open.");
const time = own("get_time", "The time now.");
const tools = [event, forecast, issues];

/** Runs a chat in which the model makes the given calls, one in each step. */
async function run(middleware, calls, { before = [], always = [time] } = {}) {
  const steps = [];
  const event = (type, fields) => ({ type, timestamp: 0, ...fields });
  const adapter = {
    kind: "text",
    name: "scripted",
    model: "scripted",
    "~types": {},
    async *chatStream({ tools = [], messages }) {
      const [toolCallName, input] = calls[steps.length] ?? [];
      const toolCallId = `call_${before.length}_${steps.length}`;
      steps.push({ tools, messages, names: tools.map(({ name }) => name) });
      yield event("RUN_STARTED", { runId: "run", threadId: "thread" });
      if (toolCallName) {
        yield event("TOOL_CALL_START", { toolCallId, toolCallName });
        yield event("TOOL_CALL_ARGS", { toolCallId, delta: JSON.stringify(input) });
        yield event("TOOL_CALL_END", { toolCallId });
      } else {
        yield event("TEXT_MESSAGE_START", { messageId: "answer", role: "assistant" });
        yield event("TEXT_MESSAGE_CONTENT", { messageId: "answer", delta: "Done." });
        yield event("TEXT_MESSAGE_END", { messageId: "answer" });
      }
      const metadata = { tanstack: { finishReason: toolCallName ? "tool_calls" : "stop" } };
      yield event("RUN_FINISHED", { runId: "run", threadId: "thread", metadata });
    },
  };
  const messages = [...before, { role: "user", content: "Lunch with Anna at noon" }];
  const options = { adapter, threadId: "thread", messages, tools: always };
  for await (const chunk of chat({ ...options, middleware: [middleware] })) {
    assert.notEqual(chunk.type, "RUN_ERROR", JSON.stringify(chunk));
  }
  return steps;
}
const search = (query) => ["search_tools", { query }];
const answers = (steps) =>
  steps.at(-1).messages.flatMap(({ role, content }) => (role === "tool" ? [content] : []));

/** What a search finds in these tools. */
function names(query, from = tools, options) {
  const [first] = toolSearch(from, options).onConfig({}, { messages: [], tools: [] }).tools;
  return first.execute({ query }).loaded;
}

test("ranks the tools", () => {
  assert.deepEqual(names("add a calendar event"), ["create_event"]);
  assert.deepEqual(names("查询天气"), ["get_forecast"]);
  assert.deepEqual(names("which date?"), ["create_event"]);
  assert.deepEqual(names("quantum"), []);
  assert.deepEqual(names("event", []), []);
  const several = "add event, schedule meeting\nlist open issues";
  assert.deepEqual(names(several).sort(), ["create_event", "list_issues"]);
  assert.equal(names(several, tools, { limit: 1 }).length, 1);
});

test("the model has the tools from the step after the search on", async () => {
  const steps = await run(toolSearch(tools), [
    search("add a calendar event"),
    ["create_event", { starts: "noon" }],
  ]);
  assert.deepEqual(
    steps.map((step) => step.names),
    [
      ["search_tools", "get_time"],
      ["search_tools", "get_time", "create_event"],
      ["search_tools", "get_time", "create_event"],
    ],
  );
  assert.deepEqual(steps[1].tools[2].inputSchema, event.inputSchema);
  assert.equal(answers(steps)[1], "create_event ran");
  const [{ description, inputSchema }] = steps[0].tools;
  assert.match(description, /loads them for your next step/);
  assert.equal(inputSchema.properties.query.description, HOW_TO_SEARCH);
});

test("another search brings tools that are not there yet", async () => {
  const everything = search("event\nissues\n天气\ntime");
  const steps = await run(toolSearch(tools, { limit: 2 }), [everything, everything, everything]);
  assert.deepEqual(
    steps.map((step) => step.names.length),
    [2, 4, 5, 5],
  );
  assert.equal(new Set(steps.at(-1).names).size, 5);
  assert.match(answers(steps)[2], /Try other words/);
});

test("the next request of a chat has the tools again", async () => {
  const middleware = toolSearch(tools);
  const before = (await run(middleware, [search("add an event")])).at(-1).messages;
  const [call] = before[1].toolCalls;
  const { name, arguments: input } = call.function;
  const parts = [
    { type: "tool-call", id: call.id, name, arguments: input, state: "complete" },
    { type: "tool-result", toolCallId: call.id, content: before[2].content, state: "complete" },
  ];
  const fromClient = [
    { id: "1", role: "user", parts: [{ type: "text", content: "Lunch at noon" }] },
    { id: "2", role: "assistant", parts },
  ];
  for (const messages of [before, fromClient]) {
    const [first] = await run(toolSearch(tools), [], { before: messages });
    assert.deepEqual(first.names, ["search_tools", "get_time", "create_event"]);
  }
  const [gone] = await run(toolSearch([issues]), [], { before });
  assert.deepEqual(gone.names, ["search_tools", "get_time"]);
  const broken = before.map((m) => (m.role === "tool" ? { ...m, content: "null" } : m));
  const [first] = await run(middleware, [], { before: broken });
  assert.deepEqual(first.names, ["search_tools", "get_time"]);
});

test("a tool that the chat has called stays when its search is forgotten", async () => {
  const calls = [search("add an event"), ["create_event", { starts: "noon" }]];
  const [question, , , ...later] = (await run(toolSearch(tools), calls)).at(-1).messages;
  const [first] = await run(toolSearch(tools), [], { before: [question, ...later] });
  assert.deepEqual(first.names, ["search_tools", "get_time", "create_event"]);
});

test("a tool that is always there comes only once", async () => {
  const calls = [search("event\nissues")];
  const steps = await run(toolSearch(tools), calls, { always: [event] });
  assert.deepEqual(steps[1].names, ["search_tools", "create_event", "list_issues"]);
});

test("reads the schemas of other libraries", () => {
  const schema = (jsonSchema) => ({ "~standard": { version: 1, vendor: "own", jsonSchema } });
  const zod = { ...event, inputSchema: schema({ input: () => event.inputSchema }) };
  assert.deepEqual(names("which date?", [zod, issues]), ["create_event"]);
  const cannot = () => {
    throw new Error("Date cannot be represented in JSON Schema");
  };
  for (const inputSchema of [schema({ input: cannot }), schema(), undefined]) {
    assert.deepEqual(names("event", [{ ...event, inputSchema }, issues]), ["create_event"]);
  }
});

test("brings what the found tools need", () => {
  const properties = { channel_id: { type: "string" } };
  const inputSchema = { type: "object", properties, required: ["channel_id"] };
  const send = { ...own("send_message", "Send a message."), inputSchema };
  const from = [send, own("list_channels", "Show all."), issues];
  assert.deepEqual(names("message the team", from), ["send_message"]);
  const both = names("message the team", from, { suppliers: 3 });
  assert.deepEqual(both, ["send_message", "list_channels"]);
});

test("the search has the name and the text that it is given", async () => {
  const options = { searchToolName: "find", howToSearch: "Ein paar deutsche Wörter." };
  const calls = [["find", { query: "event" }]];
  const steps = await run(toolSearch(tools, options), calls);
  assert.deepEqual(steps[1].names, ["find", "get_time", "create_event"]);
  assert.equal(steps[0].tools[0].inputSchema.properties.query.description, options.howToSearch);
});

test("learns from a chat", async () => {
  const middleware = toolSearch(tools);
  const lunch = search("book a table");
  assert.deepEqual((await run(middleware, [lunch]))[1].names, ["search_tools", "get_time"]);

  const calls = [lunch, search("add event"), ["create_event", {}], ["list_issues", {}]];
  const { messages } = (await run(middleware, calls)).at(-1);
  const pairs = lessons(messages, "search_tools");
  assert.deepEqual(pairs, [
    ["add event", "create_event"],
    ["book a table", "create_event"],
  ]);
  for (const [request, name] of pairs) middleware.learn(request, name);
  const after = await run(middleware, [lunch]);
  assert.deepEqual(after[1].names, ["search_tools", "get_time", "create_event"]);
});
