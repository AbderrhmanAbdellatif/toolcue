import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Index } from "toolcue";

const file = new URL("../../tests/same.json", import.meta.url);
const { servers, searches, lessons, learned, supply, suppliers } = JSON.parse(
  readFileSync(file, "utf8"),
);

function indexOf(servers) {
  const index = new Index();
  for (const { server, tools } of servers) index.add(tools, server);
  return index;
}

function compare(index, searches) {
  for (const { request, hits } of searches) {
    const found = index.search(request, 8);
    assert.deepEqual(
      found.map(({ server, name, exact }) => [server, name, exact]),
      hits.map(([server, name, , exact]) => [server, name, exact]),
      request,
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
});

test("the results after learning are those of the Rust library", () => {
  const index = indexOf(servers);
  for (const [request, server, name] of lessons) index.learn(request, name, server);
  assert.ok(learned.length > 40);
  compare(index, learned);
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
