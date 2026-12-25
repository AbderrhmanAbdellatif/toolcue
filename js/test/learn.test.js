import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Index, lessons } from "toolcue";
import { createSearch, search } from "toolcue/ai";
import { createSearchStrategy, searchStrategy } from "toolcue/strands";

const chats = JSON.parse(readFileSync(new URL("../../tests/chats.json", import.meta.url), "utf8"));
const firstTries = chats.find(({ about }) => about.startsWith("Searches that led to no call"));

const EVENT = { name: "create_event", description: "Add an event to the calendar." };
const EMAIL = { name: "send_email", description: "Send a message to people." };

function office() {
  const index = new Index();
  index.add([EVENT, { name: "list_events", description: "Show the events of a day." }], "calendar");
  index.add(EMAIL, "mail");
  return index;
}

const names = (index, request, limit) => index.search(request, limit).map(({ name }) => name);

test("a request teaches the next one like it", () => {
  const index = office();
  assert.deepEqual(names(index, "book a table tonight"), []);
  assert.equal(index.learn("book a table for Friday", "create_event", "calendar"), true);
  assert.deepEqual(names(index, "book a table tonight"), ["create_event"]);
  assert.deepEqual(names(index, "water the plants"), []);
  const [reason] = index.explain("a table", "create_event", "calendar");
  assert.deepEqual([reason.word, reason.field], ["tabl", "request"]);
});

test("a request without a word of its own teaches nothing", () => {
  const index = office();
  for (const request of ["", "do it", "4711", "!"]) {
    assert.equal(index.learn(request, "send_email", "mail"), false, request);
    assert.deepEqual(names(index, request), []);
  }
});

test("a tool can learn while it is not in the index", () => {
  const index = office();
  index.learn("tweet a picture", "post");
  assert.deepEqual(names(index, "tweet the news"), []);
  index.add({ name: "post" });
  assert.deepEqual(names(index, "tweet the news"), ["post"]);
  index.remove("post");
  assert.deepEqual(names(index, "tweet the news"), []);
  index.add({ name: "post", description: "Publish it." });
  assert.deepEqual(names(index, "tweet the news"), ["post"]);
});

test("a tool remembers its last fifty requests", () => {
  const index = office();
  const request = (n) => `xy${String.fromCharCode(97 + Math.floor(n / 26), 97 + (n % 26))}zz`;
  for (let n = 0; n < 50; n++) index.learn(request(n), "send_email", "mail");
  index.learn(request(0), "send_email", "mail"); // Now the second one is the oldest.
  index.learn(request(50), "send_email", "mail");
  assert.deepEqual(names(index, request(1)), []);
  for (const n of [0, 2, 49, 50]) assert.deepEqual(names(index, request(n)), ["send_email"]);
});

test("servers that come and go do not fill the memory", () => {
  const index = office();
  index.learn("a haircut", "create_event", "calendar");
  for (let n = 0; n < 19_999; n++) index.learn("sing a song", "sing", `session-${n}`);
  assert.deepEqual(names(index, "haircut"), ["create_event"]);
  index.learn("sing a song", "sing", "session-x");
  assert.deepEqual(names(index, "haircut"), []);
});

test("finds the lessons of a chat", () => {
  assert.ok(chats.length > 10);
  for (const { about, search, messages, lessons: expected } of chats) {
    assert.deepEqual(lessons(messages, search), expected, about);
  }
});

test("a first try finds the tool the next time", () => {
  const index = office();
  assert.deepEqual(names(index, "book a table tonight"), []);
  for (const [request, name] of lessons(firstTries.messages, "search_tools")) {
    index.learn(request, name, "calendar");
  }
  assert.deepEqual(names(index, "book a table tonight"), ["create_event"]);
});

test("a search of the AI SDK learns for every list of tools, and alone", () => {
  const own = createSearch();
  const query = "book a table";
  assert.deepEqual(own({ query, tools: [EVENT, EMAIL] }), []);
  own.learn("book a table for two", "create_event");
  assert.deepEqual(own({ query, tools: [EVENT, EMAIL] }), ["create_event"]);
  assert.deepEqual(own({ query, tools: [EMAIL] }), []);
  assert.deepEqual(own({ query, tools: [EVENT] }), ["create_event"]);
  own.learn("book a hall", "send_email");
  for (const tools of [[EVENT, EMAIL], [EMAIL], [EVENT]]) {
    const found = own({ query: "book a table in the hall", tools });
    assert.deepEqual(new Set(found), new Set(tools.map(({ name }) => name)));
  }
  assert.deepEqual(search({ query, tools: [EVENT, EMAIL] }), []);
  assert.deepEqual(createSearch()({ query, tools: [EVENT, EMAIL] }), []);
});

test("a search strategy of Strands learns about the tools of every server", async () => {
  const on = (server, tool) => ({
    ...tool,
    toolSpec: tool,
    mcpClient: { serverVersion: { name: server } },
  });
  const tools = [
    on("work", EVENT),
    on("home", { ...EMAIL }),
    on("home", { ...EVENT, name: "add" }),
  ];
  const own = createSearchStrategy();
  const ask = async (strategy) => strategy.search({ query: "book a table", tools, limit: 5 });
  assert.deepEqual(await ask(own), []);
  own.learn("book a table for two", "create_event");
  own.learn("book a table for two", "add");
  assert.deepEqual(new Set(await ask(own)), new Set([tools[0], tools[2]]));
  assert.deepEqual(await ask(searchStrategy), []);
});
