use crate::data::Dataset;
use crate::methods;
use std::hint::black_box;
use std::time::Instant;

const SHORT: &[&str] = &[
    "get current weather",
    "create calendar event",
    "search flights",
    "send email message",
    "list open issues",
];

/// The time of the work in microseconds.
pub fn median(runs: usize, mut work: impl FnMut()) -> f64 {
    let mut times: Vec<f64> = (0..runs)
        .map(|_| {
            let start = Instant::now();
            work();
            start.elapsed().as_secs_f64() * 1e6
        })
        .collect();
    times.sort_by(f64::total_cmp);
    times[runs / 2]
}

pub fn report(set: &Dataset) {
    println!("\n### Speed, median, microseconds, one thread\n");
    println!("| Method | Tools | Build the index | Search, 3 words | Search, full question |");
    println!("|---|---:|---:|---:|---:|");
    for size in [100, 1_000, 10_000] {
        let tools = &set.tools[..size];
        let long: Vec<&str> = set
            .requests
            .iter()
            .take(50)
            .map(|r| r.text.as_str())
            .collect();
        for (name, build) in methods::all() {
            if !["Codex, MCP tools", "toolcue"].contains(&name) {
                continue;
            }
            let runs = if size == 10_000 { 7 } else { 25 };
            let built = median(runs, || drop(black_box(build(tools))));
            let search = build(tools);
            let each = |requests: &[&str]| {
                median(25, || {
                    for request in requests {
                        black_box(search(request));
                    }
                }) / requests.len() as f64
            };
            println!(
                "| {name} | {size} | {built:.0} | {:.0} | {:.0} |",
                each(SHORT),
                each(&long)
            );
        }
    }
}

/// How long an agent that has just started waits for its first result, and for each other one.
/// `speed.mjs` and `speed.py` measure the same.
pub fn first_results(sets: &[Dataset], written: &Dataset) {
    let texts = written.requests.iter().flat_map(|r| r.text.lines());
    let lines: Vec<&str> = texts.filter(|l| !l.is_empty()).take(100).collect();
    println!("\n### Speed, milliseconds\n");
    println!("| Method | Tools | First search | Each other |");
    println!("|---|---:|---:|---:|");
    for (name, build) in methods::all() {
        for (set, size) in sets.iter().zip([1_000, 10_000]) {
            let tools = &set.tools[..size];
            let first = median(5, || drop(black_box(build(tools)(lines[0])))) / 1e3;
            let search = build(tools);
            let all = || lines.iter().for_each(|line| drop(black_box(search(line))));
            all();
            let each = median(5, all) / 1e3 / lines.len() as f64;
            println!("| {name} | {size} | {first:.1} | {each:.3} |");
        }
    }
}
