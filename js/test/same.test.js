import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Index } from "toolcue";

const file = new URL("../../tests/same.json", import.meta.url);
const { servers, searches } = JSON.parse(readFileSync(file, "utf8"));

test("the results are those of the Rust library", () => {
  const index = new Index();
  for (const { server, tools } of servers) index.add(tools, server);
  assert.ok(searches.length > 100);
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
});
