import assert from "node:assert/strict";
import { test } from "node:test";
import { Pairs } from "../dist/pairs.js";

test("pairs of words are found like in a map", () => {
  let seed = 7;
  const below = (end) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % end;
  };
  const [pairs, expected] = [new Pairs(), new Map()];
  for (const words of [40, 400, 25]) {
    for (let step = 0; step < 20_000; step++) {
      const [first, second] = [below(words), below(words)];
      const key = `${first} ${second}`;
      assert.equal(pairs.get(first, second), expected.get(key) ?? -1);
      const list = below(3) === 0 ? -1 : below(1_000_000);
      pairs.set(first, second, list);
      if (list === -1) expected.delete(key);
      else expected.set(key, list);
    }
    for (const [key, list] of expected)
      assert.equal(pairs.get(...key.split(" ").map(Number)), list);
  }
  assert.ok(expected.size > 10_000);
});
