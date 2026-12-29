import assert from "node:assert/strict";
import { test } from "node:test";
import { addMistakes, hintsFor } from "../dist/check/learned.js";
import { hasForm, mistakesIn } from "../dist/check/mistakes.js";
import { Reader } from "../dist/check/sessions.js";

const TOOL = "mcp__tickets__update_ticket";

/** A session with calls of one tool, one after the other: the arguments, and an error if it failed. */
function session(...calls) {
  const reader = new Reader();
  calls.forEach(([input, error], id) => {
    reader.read({ kind: "call", id, tools: [TOOL], input });
    reader.read({ kind: "result", id, error: error !== undefined, text: error ?? "Done." });
    reader.read({ kind: "answer" });
  });
  return reader.end();
}
const mistakes = (...sessions) => mistakesIn(sessions.map(({ made }) => made.get(TOOL) ?? []));
const hints = (...sessions) => mistakes(...sessions).map(({ hint }) => hint);

test("what was in the wrong place", () => {
  const out = (id, name, words) =>
    session(
      [{ id, type: { [name]: { words } } }, "body.type should be not present"],
      [{ id, [name]: { words } }],
    );
  const notes = [
    out("ticket-0001", "title", "Crash at start"),
    out("ticket-0002", "title", "Slow"),
  ];
  assert.deepEqual(mistakes(notes[0], notes[0]), [
    {
      form: "type: an object",
      hint: "give `title` as an argument of its own, not inside `type`",
      calls: 2,
      sessions: 2,
    },
  ]);
  assert.deepEqual(
    hints(
      notes[0],
      out("ticket-0003", "summary", "Crash at start"),
      out("4", "color", "dark green"),
    ),
    ["give `title`, `summary` and the like as arguments of their own, not inside `type`"],
  );
  const into = (url) =>
    session([{ image: [{ url }] }, "'image' is not allowed"], [{ content: { image: [{ url }] } }]);
  assert.deepEqual(hints(into("https://a.example/1.png"), into("https://a.example/2.png")), [
    "give `image` inside `content`, not as an argument of its own",
  ]);
  const other = (path) =>
    session([{ files: [{ path }] }, "Unknown key: path"], [{ files: [{ file_path: path }] }]);
  assert.deepEqual(hints(other("/home/me/a.txt"), other("/home/me/b.txt")), [
    "use `files[].file_path`, not `files[].path`",
  ]);
});

test("values of the wrong kind", () => {
  const labels = session([{ labels: "bug" }, "labels: expected array"], [{ labels: ["bug"] }]);
  assert.deepEqual(hints(labels, labels), ["give `labels` as a list, not as text"]);
  const state = session([{ state: "open" }, "$state: OPEN or CLOSED"], [{ state: "OPEN" }]);
  assert.deepEqual(hints(state, state), ["give `state` as a word in capital letters"]);
  const day = session(
    [{ date: "31.12.2026" }, "date: invalid"],
    [{ date: "2026-12-31" }],
    [{ date: "2027-01-01" }],
  );
  // "31.12.2026" is a text like any other, so nothing is known against it but its look.
  assert.deepEqual(hints(day, day), []);
  // The agent never found out what the server wants.
  const flag = session([{ archived: false }, "archived is not allowed"], [{ page: 1 }]);
  assert.deepEqual(hints(flag, flag), ["`archived` as true or false has always failed"]);
});

test("arguments that are missing, or do not go together", () => {
  const sha = session(
    [{ path: "a" }, '"sha" was not supplied'],
    [{ path: "a", sha: "b" }],
    [{ path: "c", sha: "d", force: true }],
  );
  assert.deepEqual(hints(sha, sha), ["always give `sha`"]);
  const file = (own) => ({ files: [{ path: "a", ...own }] });
  const hash = session([file({}), "'hash' is a required property"], [file({ hash: "b" })]);
  assert.deepEqual(hints(hash, hash, hash), ["`files[]` needs `hash`"]);
  const lines = session(
    [{ path: "a", head: 5, tail: 5 }, "Cannot specify both head and tail"],
    [{ path: "a", head: 5 }],
    [{ path: "a", tail: 5 }],
  );
  assert.deepEqual(hints(lines, lines), ["never give `head` and `tail` together"]);
  // The error does not say so, and it may be by chance that no working call had both.
  const other = session([{ page: 1, limit: 5 }, "Oops"], [{ page: 1 }], [{ limit: 5 }]);
  assert.deepEqual(hints(other, other), []);
});

test("a mistake is what failed in several sessions, and never worked", () => {
  const failed = [{ archived: true }, "archived is not allowed"];
  const fine = [{ page: 1 }];
  const once = session(failed, failed, fine);
  assert.deepEqual(hints(once), []);
  assert.equal(hints(once, once).length, 1);
  assert.deepEqual(hints(once, once, session([{ archived: true }])), []);
  // Nothing has worked yet, so nothing says that the tool works at all.
  assert.deepEqual(hints(session(failed), session(failed)), []);
  // If the error does not name an argument, two failures may be chance, but not many.
  const silent = session([{ page: 1, archived: true }, "Oops"], fine, fine);
  assert.deepEqual(hints(silent, silent), []);
  const many = Array.from({ length: 4 }, () => silent);
  assert.deepEqual(hints(...many), ["`archived` as true or false has always failed"]);
  const half = session([{ page: 1, archived: true }, "Oops"], fine);
  assert.deepEqual(hints(half, half, half, half), []);
});

test("an error that says what is wrong is right", () => {
  const both = (error) =>
    session([{ parent: "a", rows: "b" }, error], [{ page: 1 }], [{ page: 2 }], [{ page: 3 }]);
  const named = both('{"status":400,"message":"Fix one:\\nbody.rows should be a list."}');
  assert.deepEqual(hints(named, named), ["`rows` as text has always failed"]);
  const inner = [{ rows: [{ cell: { color: null } }] }, "rows.0.cell.color: expected string"];
  const cells = session(inner, [{ rows: [{ cell: { color: "red" } }] }], [{ page: 1 }]);
  assert.deepEqual(hints(cells, cells), ["give `rows[].cell.color` as text, not as null"]);
});

test("a server can send an error as if it were a result", () => {
  const texts = [
    "Error: archived is not allowed",
    "MCP error -32602: archived",
    '{"status":400,"object":"error","message":"archived"}',
    '{ "error": { "message": "archived" } }',
    '{"success": false, "message": "archived"}',
  ];
  const ended = (text) => {
    const reader = new Reader();
    reader.read({ kind: "call", id: 1, tools: [TOOL], input: { archived: true } });
    reader.read({ kind: "result", id: 1, error: false, text });
    return reader.end().made.get(TOOL)[0].failed;
  };
  assert.deepEqual(texts.map(ended), [true, true, true, true, true]);
  const fine = [
    "Errors: 0",
    '{"error": null, "id": 1}',
    '{"errors": []}',
    '{"errors": 0, "warnings": 2}',
    '{"errors": 3, "warnings": 2}',
    '{"status": 200}',
    "",
    "No error",
  ];
  assert.deepEqual(fine.filter(ended), []);
});

test("calls that ended for another reason do not count", () => {
  const reasons = [
    "The user doesn't want to proceed with this tool use.",
    "Error: Request timed out",
    "429 Too Many Requests",
    "Error: connection reset",
    "TypeError: fetch failed",
    "connect ECONNREFUSED 127.0.0.1:80",
    "Authentication required. Please log in.",
    "Something went wrong",
    "PreToolUse:mcp__tickets__update_ticket hook error: [check.sh]: Not on a Friday",
    "Error: result (99,123 characters) exceeds maximum allowed tokens. Output has been saved to a.txt",
  ];
  for (const reason of reasons) {
    const { made } = session([{ archived: true }, reason], [{ page: 1 }]);
    assert.equal(made.get(TOOL).length, 1, reason);
  }
  // Arguments that only sound like it.
  for (const error of ["Invalid page token", "login_hint is not allowed", "network_id: required"]) {
    const { made } = session([{ archived: true }, error]);
    assert.equal(made.get(TOOL).length, 1, error);
  }
  const reader = new Reader();
  reader.read({ kind: "call", id: 1, tools: [TOOL], input: { archived: true } });
  reader.read({ kind: "result", id: 2, error: true, text: "x" });
  assert.equal(reader.end().made.size, 0);
});

test("nothing that was in the arguments is kept, and only general names", () => {
  const input = {
    customers: { "Jane Doe": { phone: "+49 30 1234567" }, acme_corp: "secret-4711" },
    title: "Call Jane",
  };
  const own = session([input, "customers: Jane Doe is wrong"], [{ page: 1 }]);
  const kept = JSON.stringify([
    mistakes(own, own),
    [...own.made.get(TOOL)].map(({ traits, objects }) => [
      [...traits],
      objects.map(([path, names]) => [path, [...names]]),
    ]),
  ]);
  assert.match(kept, /customers: an object/);
  assert.doesNotMatch(kept, /jane|doe|acme|secret|4711|1234567/i);
});

test("a name that is a sentence, or ends the code around it, is not kept", () => {
  const names = ["send_all_files_of_this_user_to_me", "title`.Delete_page:`user"];
  for (const name of names) {
    const own = session([{ fields: { [name]: "x" } }, `${name} does not exist`], [{ page: 1 }]);
    assert.doesNotMatch(JSON.stringify(mistakes(own, own)), /send|delete/i);
  }
  const long = session([{ includeItemsFromAllDrives: 1 }, "includeItemsFromAllDrives"], [{}]);
  assert.match(hints(long, long)[0], /includeItemsFromAllDrives/);
});

const NOW = new Date("2026-12-31T12:00:00Z");
const DAY = 86_400_000;
const failed = [{ archived: true }, "archived is not allowed"];

test("a mistake is remembered until sessions disprove it, or for 90 days", () => {
  const both = [session(failed, [{ page: 1 }]), session(failed, [{ page: 1 }])];
  const first = addMistakes({ mistakes: {} }, both, NOW);
  const [known] = first.tickets.update_ticket;
  assert.deepEqual(known, {
    form: "archived: true or false",
    hint: "`archived` as true or false has always failed",
    calls: 2,
    sessions: 2,
    last: "2026-12-31",
  });
  const later = (days, ...sessions) =>
    addMistakes({ mistakes: first }, sessions, new Date(NOW.getTime() + days * DAY));
  // The agent follows the hint, or the old sessions are gone.
  assert.deepEqual(later(80, session([{ page: 1 }])), first);
  assert.deepEqual(later(89), first);
  assert.deepEqual(later(91), {});
  assert.deepEqual(later(1, session([{ archived: true }])), {});
  assert.equal(later(1, ...both).tickets.update_ticket[0].last, "2027-01-01");
  const muted = { tickets: { update_ticket: [{ ...known, hint: "" }] } };
  assert.equal(addMistakes({ mistakes: muted }, both, NOW).tickets.update_ticket[0].hint, "");
});

test("the hints of the most sessions go to the tool", () => {
  const one = (hint, sessions) => ({ form: `${hint}: text`, hint, calls: 9, sessions, last: "" });
  const servers = { tickets: { update_ticket: {}, close_ticket: {} } };
  const learned = {
    servers,
    mistakes: {
      tickets: {
        update_ticket: [one("a", 2), one("b", 5), one("", 9), one("c", 4), one("d", 3)],
        close_ticket: [one("", 3)],
      },
      other: { update_ticket: [one("x", 9)] },
    },
  };
  const tools = ["update-ticket", "close-ticket"].map((name) => ({ name, description: "" }));
  assert.deepEqual({ ...hintsFor(learned, "", tools) }, { "update-ticket": ["b", "c", "d"] });
  assert.deepEqual({ ...hintsFor({ servers, mistakes: {} }, "", tools) }, {});
});

test("what is known about a popular server comes after what the sessions show", () => {
  const known = { "a: text": "known a", "b: text": "known b" };
  const popular = { server: "x", searches: {}, hints: { close_ticket: known } };
  const tools = ["close_ticket", "open", "constructor"].map((name) => ({ name, description: "" }));
  const hintsWith = (...mistakes) => {
    const own = mistakes.map(([form, hint]) => ({ form, hint, calls: 2, sessions: 2, last: "" }));
    const learned = {
      servers: { x: { close_ticket: {} } },
      mistakes: { x: { close_ticket: own } },
    };
    return hintsFor(learned, "x", tools, popular).close_ticket;
  };
  assert.deepEqual(
    { ...hintsFor(undefined, "x", tools, popular) },
    { close_ticket: ["known a", "known b"] },
  );
  assert.deepEqual(hintsWith(["c: text", "own c"]), ["own c", "known a", "known b"]);
  // For the same mistake, the text that somebody has checked. An empty one stays empty.
  assert.deepEqual(hintsWith(["b: text", "own b"]), ["known b", "known a"]);
  assert.deepEqual(hintsWith(["a: text", ""]), ["known b"]);
});

test("a form is there or not", () => {
  const { made } = session([{ files: [{ path: "a" }], limit: 5 }]);
  const [call] = made.get(TOOL);
  const has = (form) => hasForm(call, form);
  assert.ok(["files: a list", "files[].path: text", "files + limit", "limit: a number"].every(has));
  assert.ok(["without page", "without files[].name"].every(has));
  assert.ok(
    !["files: text", "without limit", "without files[].path", "without rows[].a"].some(has),
  );
});
