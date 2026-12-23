# Contributing

Bug reports with a tool list and a request that should have found something else are the most useful contribution.

```sh
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

A change to the ranking needs numbers. Run the benchmark before and after, tune only on the four tuning datasets, and show all of the results, also the ones that got worse:

```sh
python3 benchmark/prepare.py
cd benchmark && cargo run --release
```

The crate stays small: no `unsafe`, no dependency besides `serde_json`, and Rust 1.74 must keep working.
