# Contributing

Bug reports with a tool list and a request that should have found something else are the most useful contribution.

```sh
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
(cd js && npm ci && npm test)
pip install pytest "./python[mcp]" && pytest python/tests    # and the extras of the frameworks that you change
```

A change to the ranking needs numbers. Run the benchmark before and after, tune only on the four tuning datasets, and show all of the results, also the ones that got worse:

```sh
python3 benchmark/prepare.py
cd benchmark && cargo run --release
```

What a model searches for matters more than any rule here. So the searches of another model are welcome too: `python3 benchmark/agent.py MODEL` writes them to a file and measures them.

The same holds for learning, with `cargo run --release -- data learn`, and for the suppliers. There the numbers come from `pip install ./python && python3 benchmark/suppliers.py`. An MCP server where a proposal is wrong or missing is welcome as an issue, best with its answer to `tools/list`.

The ranking exists twice, in `src` and in `js/src`, and a change goes into both. `UPDATE_SAME=1 cargo test --test same` writes the new results of the crate to `tests/same.json`, and `npm test` then says whether the npm package gives the same. `lessons` exists in Python and in TypeScript, and both must read the chats in `tests/chats.json` alike.

`toolcue check` repeats the searches of other projects in `js/src/check/searches.ts`. When one of them changes, change the rule and its version there and in `docs/CHECK.md`. Then `node benchmark/ported.mjs` compares it with the original and writes what the original finds to `js/fixtures/originals.json`, for `npm test`.

The crate stays small: no `unsafe`, no dependency besides `serde_json`, and Rust 1.74 must keep working.
