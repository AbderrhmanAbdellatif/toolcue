import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HOW_TO_SEARCH, Index } from "toolcue";

const file = new URL("../../tests/same.json", import.meta.url);
const same = JSON.parse(readFileSync(file, "utf8"));
const { servers, searches, scripts, languages, lessons, learned } = same;
const { several, filtered, supply, suppliers } = same;

function indexOf(servers) {
  const index = new Index();
  for (const { server, tools } of servers) index.add(tools, server);
  return index;
}

function compare(index, cases) {
  for (const { request = "", searches, without, hits } of cases) {
    const allowed = without && (({ server }) => !without.includes(server));
    const found = searches ? index.searchAll(searches, 8) : index.search(request, 8, allowed);
    assert.deepEqual(
      found.map(({ server, name, exact }) => [server, name, exact]),
      hits.map(([server, name, , exact]) => [server, name, exact]),
      `${request}${searches ?? ""}`,
    );
    found.forEach(({ name, score }, at) => {
      const difference = Math.abs(score - hits[at][2]);
      assert.ok(difference <= 1e-5 * score, `${request}: ${name} has ${score}`);
    });
  }
}

test("the results are those of the Rust library", () => {
  assert.ok(searches.length > 100);
  compare(indexOf(servers), searches);
  assert.ok(languages.length > 5);
  compare(indexOf(scripts), languages);
});

test("the results after learning are those of the Rust library", () => {
  const index = indexOf(servers);
  for (const [request, server, name] of lessons) index.learn(request, name, server);
  assert.ok(learned.length > 40);
  compare(index, learned);
  assert.ok(several.length > 15);
  compare(index, several);
  assert.ok(filtered.length > 15);
  compare(index, filtered);
});

test("the text for the model is that of the Rust library", () => {
  assert.equal(HOW_TO_SEARCH, same.how_to_search);
});

test("the suppliers are those of the Rust library", () => {
  const index = indexOf(supply);
  assert.ok(suppliers.length > 60);
  for (const { for: tools, found } of suppliers) {
    const hits = tools.map(([server, name]) => ({ server, name }));
    assert.deepEqual(
      index.suppliers(hits, 8).map((s) => [s.server, s.name, s.param, s.neededBy]),
      found,
      JSON.stringify(tools),
    );
  }
});
