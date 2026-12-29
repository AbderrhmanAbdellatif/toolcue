import assert from "node:assert/strict";
import { test } from "node:test";
import { Index } from "toolcue";

const event = {
  name: "create_event",
  description: "Add an event to the calendar.",
  inputSchema: {
    type: "object",
    properties: { start_time: { type: "string", description: "When it starts" } },
  },
};
const email = {
  type: "function",
  function: {
    name: "sendEmail",
    description: "Send a message.",
    parameters: {
      type: "object",
      properties: { priority: { type: "string", enum: ["urgent", "normal"] } },
    },
  },
};

function office() {
  const index = new Index();
  assert.equal(index.add([event, email], "office"), 2);
  return index;
}

const names = (index, request, limit) => index.search(request, limit).map((hit) => hit.name);

test("finds tools by name, description, parameter and value", () => {
  const index = office();
  assert.deepEqual(names(index, "add something to my calendar"), ["create_event"]);
  assert.deepEqual(names(index, "starts"), ["create_event"]);
  assert.deepEqual(names(index, "urgent"), ["sendEmail"]);
  assert.deepEqual(names(index, "quantum"), []);
  assert.deepEqual(names(index, ""), []);
  assert.deepEqual(new Index().search("event"), []);
});

test("exact names come first", () => {
  const index = office();
  for (const request of [
    "createEvent",
    "Create Event",
    "mcp__office__create_event",
    "use `create_event`",
  ]) {
    const [hit] = index.search(request, 1);
    assert.deepEqual([hit.name, hit.server, hit.exact], ["create_event", "office", true], request);
  }
  assert.equal(index.search("calendar event", 1)[0].exact, false);
});

test("an exact name beats a tool with more matches", () => {
  const index = new Index();
  index.add([{ name: "run" }, { name: "run_run", description: "Run, run, run." }]);
  const [first, second] = index.search("run");
  assert.deepEqual([first.name, first.exact, second.exact], ["run", true, false]);
  assert.ok(second.score > first.score);
});

test("covered words count less the next time", () => {
  const index = new Index();
  const add = (name, description) => index.add({ name, description });
  for (let at = 0; at < 6; at++) add(`filler_${at}`, "Unrelated.");
  for (const place of ["city", "town", "place"]) add(`weather_${place}`, "Weather.");
  add("music", "Starts, stops, or repeats a song.");
  add("other_music", "Sells instruments, notes, and lessons.");
  add("old_music", "Sells records.");
  assert.deepEqual(names(index, "weather music", 3), ["weather_city", "music", "weather_place"]);
});

test("reads every format", () => {
  const parameters = { type: "object", properties: { city: { type: "string" } } };
  const tool = { name: "get_weather", description: "Forecast." };
  for (const tools of [
    { ...tool, inputSchema: parameters },
    { ...tool, input_schema: parameters },
    { ...tool, parameters },
    { ...tool, parametersJsonSchema: parameters },
    { type: "function", function: { ...tool, parameters } },
    { jsonrpc: "2.0", id: 1, result: { tools: [{ ...tool, inputSchema: parameters }] } },
    [{ functionDeclarations: [{ ...tool, parameters }] }],
    { function_declarations: [{ ...tool, parameters }] },
  ]) {
    const index = new Index();
    assert.equal(index.add(tools, "w"), 1);
    assert.equal(index.search("forecast")[0]?.server, "w", JSON.stringify(tools));
    assert.deepEqual(names(index, "city"), ["get_weather"], JSON.stringify(tools));
  }
  const index = new Index();
  index.add([
    { type: "namespace", name: "crm", tools: [{ type: "function", name: "get_customer" }] },
    { name: "t1", title: "Currency converter" },
    { name: "t2", annotations: { title: "Language detector" } },
  ]);
  assert.equal(index.search("customer")[0].server, "crm");
  assert.deepEqual(names(index, "currency"), ["t1"]);
  assert.deepEqual(names(index, "language"), ["t2"]);
});

test("reads nested and shared schemas", () => {
  const index = new Index();
  index.add({
    name: "book",
    inputSchema: {
      type: "object",
      properties: {
        guests: { type: "array", items: { properties: { passport: { description: "Document" } } } },
        room: { anyOf: [{ enum: ["penthouse", 3, null] }, { type: "null" }] },
        meal: { $ref: "#/$defs/Meal" },
        kind: { const: "reservation" },
        odd: true,
      },
      $defs: { Meal: { enum: ["breakfast"] }, Address: { properties: { postcode: {} } } },
      additionalProperties: false,
    },
  });
  for (const request of ["passport", "penthouse", "breakfast", "reservation", "postcode"]) {
    assert.deepEqual(names(index, request), ["book"], request);
  }
});

test("reads schemas that contain themselves", () => {
  const node = { type: "object", properties: { label: { type: "string" } } };
  for (const link of ["left", "right", "parent", "next"]) node.properties[link] = node;
  const index = new Index();
  index.add({ name: "tree", inputSchema: node });
  assert.deepEqual(names(index, "label"), ["tree"]);
  const list = [];
  list.push(list);
  assert.throws(() => index.add(list), TypeError);
});

test("adds nothing when something is not a tool", () => {
  const index = new Index();
  const wrong = { name: "TypeError", message: "expected a tool or a list of tools" };
  for (const tools of ["text", null, 5, undefined, [1]]) {
    assert.throws(() => index.add(tools), wrong);
  }
  assert.throws(() => index.add([{ name: "good" }, { description: "no name" }]), {
    name: "TypeError",
    message: "the tool at position 1 has no name",
  });
  assert.equal(index.size, 0);
  assert.equal(index.add([]), 0);
});

test("tools can be replaced and removed", () => {
  const index = office();
  assert.equal(
    index.add({ name: "sendEmail", description: "Schedule a newsletter." }, "office"),
    1,
  );
  assert.equal(index.size, 2);
  assert.deepEqual(names(index, "newsletter"), ["sendEmail"]);
  assert.deepEqual(names(index, "urgent"), []);
  assert.equal(index.remove("sendEmail"), false);
  assert.equal(index.remove("sendEmail", "office"), true);
  assert.equal(index.remove("sendEmail", "office"), false);
  assert.deepEqual(names(index, "newsletter"), []);
  assert.equal(index.removeServer("office"), 1);
  assert.equal(index.removeServer("office"), 0);
  assert.equal(index.size, 0);
});

test("the filter runs before the limit", () => {
  const index = new Index();
  for (let at = 0; at < 100; at++) index.add({ name: "read_file" }, `s${at}`);
  const hits = index.search("read file", 5, ({ server }) => server === "s77");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].server, "s77");
  assert.equal(index.search("read_file", 5, () => false).length, 0);
  assert.equal(index.search("read_file").length, 5);
  assert.equal(index.search("read_file", 70).length, 70);
  assert.equal(index.search("read_file", Infinity).length, 100);
  assert.deepEqual(index.search("read_file", 0), []);
});

test("a word of a hidden tool hides no other tool", () => {
  const index = new Index();
  index.add({ name: "list_repositories", description: "Show all of them." }, "git");
  index.add({ name: "repo_audit", description: "Check the repo of a user." }, "admin");
  // "repo" is a word of the hidden tool only, so it stands for "repository" here.
  const mine = (request) => index.search(request, 5, ({ server }) => server === "git");
  assert.deepEqual(names(index, "repo"), ["repo_audit"]);
  for (const request of ["repo", "show the repo"]) {
    assert.deepEqual(
      mine(request).map(({ name }) => name),
      ["list_repositories"],
    );
  }
});

test("several searches each get their tool", () => {
  const index = new Index();
  index.add([
    { name: "get_forecast", description: "Weather of the next days." },
    { name: "send_message", description: "Write to a person." },
    { name: "list_messages", description: "Show all messages." },
  ]);
  const found = (...search) => index.searchAll(...search).map(({ name }) => name);
  const searches = ["weather forecast, temperature", "send message, write an email"];
  assert.deepEqual(found(searches, 2).sort(), ["get_forecast", "send_message"]);
  assert.deepEqual(index.searchAll(`1. ${searches.join("\n2. ")}\n`), index.searchAll(searches));
  assert.deepEqual(
    found(searches, 5, ({ name }) => name !== "send_message"),
    ["get_forecast", "list_messages"],
  );
  assert.ok(index.searchAll(searches).every(({ score }) => score > 0 && score <= 1));
  assert.deepEqual(found("send message"), ["send_message", "list_messages"]);
  for (const limit of [0, -1, NaN]) assert.deepEqual(found(searches, limit), []);
  assert.equal(found(searches, Infinity).length, 3);
  assert.deepEqual(found([]), []);
  assert.deepEqual(found(" \n "), []);
  assert.deepEqual(new Index().searchAll(searches), []);
});

const ids = (...required) => ({
  properties: Object.fromEntries(required.map((name) => [name, { type: "string" }])),
  required,
});

function chat() {
  const index = new Index();
  index.add(
    [
      { name: "send_message", inputSchema: ids("channel_id", "text") },
      { name: "list_channels", inputSchema: ids("team_id") },
      { name: "list_teams" },
    ],
    "chat",
  );
  return index;
}

test("supplies what the hits need", () => {
  const index = chat();
  const hits = index.search("send");
  assert.deepEqual(names(index, "send"), ["send_message"]);
  const [first, second] = index.suppliers(hits);
  assert.deepEqual(first, {
    name: "list_channels",
    server: "chat",
    param: "channel_id",
    neededBy: "send_message",
  });
  assert.deepEqual([second.name, second.neededBy], ["list_teams", "list_channels"]);
  assert.deepEqual(index.suppliers([first]), [second]);
  assert.deepEqual(index.suppliers(hits, 1), [first]);
  assert.deepEqual(index.suppliers(hits, Infinity), [first, second]);
  for (const limit of [0, -1, NaN]) assert.deepEqual(index.suppliers(hits, limit), []);
  for (const tools of [[], [{ name: "send_message" }], [{ name: "gone", server: "chat" }]]) {
    assert.deepEqual(index.suppliers(tools), []);
  }
  assert.deepEqual(new Index().suppliers(hits), []);
});

test("supplies only what is allowed and there", () => {
  const index = chat();
  const hits = index.search("send");
  const asked = [];
  index.suppliers(hits, 3, (hit) => !asked.push(hit));
  assert.deepEqual(asked[0], { name: "list_channels", server: "chat", score: 0, exact: false });
  assert.deepEqual(
    index.suppliers(hits, 3, ({ name }) => name === "list_teams"),
    [],
  );
  index.add({ name: "find_channels", inputSchema: ids("query") }, "chat");
  index.remove("list_channels", "chat");
  assert.deepEqual(
    index.suppliers(hits).map(({ name }) => name),
    ["find_channels"],
  );
});

test("reads results and shared schemas for suppliers", () => {
  const index = new Index();
  const person = { properties: { id: { type: "string" } } };
  const people = { $ref: "#/$defs/People" };
  const next = { $ref: "#" };
  index.add([
    {
      name: "block",
      inputSchema: {
        properties: { params: { $ref: "#/$defs/Block" } },
        $defs: { Block: ids("customer_id") },
      },
    },
    {
      name: "get_order",
      outputSchema: {
        properties: { next, customers: people },
        $defs: { People: { type: "array", items: person } },
      },
    },
  ]);
  const [found] = index.suppliers([{ name: "block" }]);
  assert.deepEqual([found?.name, found?.param], ["get_order", "customer_id"]);
});

test("explains a result", () => {
  const index = office();
  const [hit] = index.search("urgent email");
  const reasons = index.explain("urgent email", "sendEmail", "office");
  assert.deepEqual(reasons.map(({ word, field }) => [word, field]).sort(), [
    ["email", "name"],
    ["urgent", "param_value"],
  ]);
  const sum = reasons.reduce((total, { score }) => total + score, 0);
  assert.ok(Math.abs(sum - hit.score) < 1e-5);
  assert.deepEqual(index.explain("urgent email", "sendEmail"), []);
  assert.deepEqual(index.explain("calendar", "sendEmail", "office"), []);
});

const WORDS = `get create list weather event calendar file user message issue search flight price
  convert image city HTTPServer sha256 données 天气 طقس الطقس احسب حساب the of`.split(/\s+/);

function randomOf(seed) {
  const below = (end) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % end;
  };
  const words = (most, joint) =>
    Array.from({ length: 1 + below(most) }, () => WORDS[below(WORDS.length)]).join(joint);
  const tool = () => {
    const [value, id] = [words(2, "_"), `${words(1, "")}_id`];
    return {
      name: words(3, "_"),
      description: words(12, " "),
      parameters: {
        properties: {
          [value]: { description: words(6, " "), enum: [words(2, " ")] },
          [id]: { description: words(6, " ") },
        },
        required: [[], [value], [id]][below(3)],
      },
    };
  };
  return { below, words, tool };
}

test("a changed index equals a new one, in any order", () => {
  const { below, words, tool } = randomOf(23);
  let supplied = 0;
  for (let round = 0; round < 10; round++) {
    const index = new Index();
    const tools = new Map();
    for (let step = 0; step < 200; step++) {
      const server = ["", "a", "b_c"][below(3)];
      if (below(3) === 0 && tools.size > 0) {
        const [key, [old, from]] = [...tools][below(tools.size)];
        assert.equal(index.remove(old.name, from), true);
        tools.delete(key);
      } else {
        const next = tool();
        index.add(next, server);
        tools.set(`${server}/${next.name}`, [next, server]);
      }
      assert.equal(index.size, tools.size);
      if (below(5) === 0) index.suppliers(index.search(words(8, " ")));
    }
    const fresh = new Index();
    for (const [next, server] of [...tools.values()].reverse()) fresh.add(next, server);
    for (let at = 0; at < 40; at++) {
      const request = words(8, " ");
      const hits = index.search(request, 7);
      assert.deepEqual(hits, fresh.search(request, 7), request);
      const suppliers = index.suppliers(hits, 7);
      assert.deepEqual(suppliers, fresh.suppliers(hits, 7), request);
      supplied += suppliers.length;
    }
  }
  assert.ok(supplied > 100, supplied);
});

test("the forms of a word are right after each change", () => {
  // Searches for the first letters of words that come and go, between the changes.
  let seed = 7;
  const random = (below) => (seed = (seed * 16807) % 2147483647) % below;
  const word = () => ["repo", "invo", "cale", "mess"][random(4)] + "abcdefgh".slice(random(8));
  const index = new Index();
  const tools = new Map();
  for (let round = 0; round < 400; round++) {
    const name = `t${random(30)}`;
    if (tools.has(name) && random(2) === 0) {
      index.remove(name);
      tools.delete(name);
    } else {
      const tool = { name, description: `${word()} ${word()} ${word()}` };
      index.add(tool);
      tools.set(name, tool);
    }
    if (random(3) > 0) continue;
    const fresh = new Index();
    fresh.add([...tools.values()]);
    const request = `${word().slice(0, 3 + random(5))} ${word().slice(0, 4)}x`;
    assert.deepEqual(index.search(request, 40), fresh.search(request, 40), request);
  }
});

test("a very long word does not stop the search", () => {
  const index = new Index();
  index.add([{ name: "send_email" }, { name: "read_file" }]);
  assert.deepEqual(names(index, `email ${"acgt".repeat(250_000)} to me`), ["send_email"]);
});

test("long names and wide results do not stop the suppliers", () => {
  const index = new Index();
  const fields = Array.from({ length: 1000 }, (_, at) => [`field_${at}`, { $ref: "#" }]);
  index.add([
    { name: "remove_user", inputSchema: ids("user_id") },
    { name: `get_${"user_".repeat(50_000)}` },
    { name: "read_all", outputSchema: { properties: Object.fromEntries(fields) } },
    { name: "list_users" },
  ]);
  const start = performance.now();
  const [found] = index.suppliers([{ name: "remove_user" }]);
  assert.equal(found.name, "list_users");
  assert.ok(performance.now() - start < 2000);
});

test("odd tools do not take the time of others", () => {
  const many = (count, make) => Array.from({ length: count }, (_, at) => make(at));
  const users = many(3000, (at) => `${"_".repeat(at / 50)}user_id${"_".repeat(at % 50)}`);
  const page = ids("page_id");
  page.properties.page_id.description = `a${"_".repeat(100_000)}b`;
  const kinds = { $defs: { Any: { type: many(5000, () => "null") } } };
  const index = new Index();
  index.add([
    ...many(3000, (at) => ({ name: `list_${at}_users` })),
    { name: "remove", inputSchema: ids(...users) },
    { name: "open", inputSchema: page },
    { name: "close", inputSchema: { ...ids(...users, `${"source_".repeat(50_000)}id`), ...kinds } },
    { name: "read", outputSchema: { properties: ids(...users).properties, ...kinds } },
    { name: "send", inputSchema: ids("channel_id") },
    { name: "list_channels" },
  ]);
  index.add([{ name: "search", description: "page ".repeat(100_000) }], "wiki");
  index.add({ name: "remove", inputSchema: ids(...many(99, (at) => `page${at}_id`)) }, "wiki");
  const start = performance.now();
  assert.equal(index.suppliers([{ name: "remove" }, { name: "close" }]).length, 1);
  assert.equal(index.suppliers([{ name: "send" }, { name: "remove" }]).length, 2);
  assert.equal(index.suppliers([{ name: "remove" }, { name: "send" }]).length, 1);
  assert.equal(index.suppliers([{ name: "remove", server: "wiki" }]).length, 1);
  assert.equal(index.suppliers([{ name: "open" }]).length, 0);
  assert.equal(index.suppliers([{ name: "send" }])[0].name, "list_channels");
  assert.ok(performance.now() - start < 10_000);
});

test("any text is safe", () => {
  const { below } = randomOf(91);
  const pool = [
    ..."aZ9_-. :/\\\"'\n\t\0éİıßæ漢かな한글ًـأى٣۴🙂\u0301\u200B\u{10FFFF}ǅﬁ",
    "\uD83D",
    "\uDE42",
  ];
  const text = (most) =>
    Array.from({ length: below(most) }, () => pool[below(pool.length)]).join("");
  const index = new Index();
  for (const name of ["constructor", "__proto__", "toString"]) index.add({ name });
  assert.deepEqual(names(index, "constructor"), ["constructor"]);
  for (let at = 0; at < 300; at++) {
    const id = `${text(6)}Id`;
    const properties = {
      [text(10)]: { description: text(20), enum: [text(8)] },
      [id]: { description: text(40) },
    };
    const parameters = { properties, required: [id] };
    index.add(
      { name: `x${text(20)}`, title: text(10), description: text(60), parameters },
      text(6),
    );
  }
  for (let at = 0; at < 1000; at++) {
    const request = text(40);
    const hits = index.search(request);
    assert.ok(index.suppliers(hits).length <= 3);
    for (const { name, server, score } of hits) {
      assert.ok(Number.isFinite(score));
      index.explain(request, name, server);
    }
  }
});
