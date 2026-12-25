//! What a search finds when a model wrote it, and not the user.

use crate::compare::{interval, mean};
use crate::data::{Dataset, Definition, Request};
use crate::methods::{self, Method, Search, LIMIT};
use crate::score::Score;
use crate::View;
use std::fs::OpenOptions;
use std::io::Write;

/// The searches that an agent made, against the tools that its own search showed it, and the
/// requests of other sets next to the searches that a model wrote for them.
pub fn report(agent: &Dataset, written: &[Dataset], views: &[View]) {
    recorded(agent);
    if std::env::var_os("TOOLCUE_DETAILS").is_some() {
        outcomes(written);
    }
    for (label, pick) in views {
        println!("\n### The request itself → what a model searched for: {label}\n");
        let heads: Vec<&str> = written.iter().map(|set| set.name.as_str()).collect();
        println!("| Method | {} |", heads.join(" | "));
        println!("|---|{}", "---:|".repeat(heads.len()));
        for method in methods::all() {
            let cells = written.iter().map(|set| {
                let one = (method.1)(&set.tools);
                let several = several(method, &set.tools);
                let score = |search: &dyn Fn(&Request) -> Vec<usize>| {
                    let found: Vec<Vec<usize>> = set.requests.iter().map(search).collect();
                    pick(&Score::mean(&found, &set.requests))
                };
                let (before, after) = (score(&|r| one(&r.original)), score(&|r| several(&r.text)));
                format!("{before:.1} → {after:.1}")
            });
            println!(
                "| {} | {} |",
                method.0,
                cells.collect::<Vec<_>>().join(" | ")
            );
        }
    }
}

/// Whether every needed tool is in the first 5, for each request and method.
fn outcomes(written: &[Dataset]) {
    for method in methods::all() {
        for set in written {
            let one = (method.1)(&set.tools);
            let several = several(method, &set.tools);
            let all = |found: Vec<usize>, r: &Request| 100.0 * Score::of(&found, r).all5;
            let before = set.requests.iter().map(|r| all(one(&r.original), r));
            keep(method.0, &format!("{}, request", set.name), before);
            let after = set.requests.iter().map(|r| all(several(&r.text), r));
            keep(method.0, &set.name, after);
        }
    }
}

/// Adds the outcome of each task to the file that `TOOLCUE_DETAILS` names.
fn keep(search: &str, set: &str, hits: impl Iterator<Item = f64>) {
    let Some(path) = std::env::var_os("TOOLCUE_DETAILS") else {
        return;
    };
    let hits: Vec<u8> = hits.map(|hit| u8::from(hit > 0.0)).collect();
    let line = serde_json::json!({ "search": search, "set": set, "hits": hits });
    let file = OpenOptions::new().create(true).append(true).open(path);
    writeln!(file.expect("a file to write to"), "{line}").expect("room for a line");
}

/// With one search in each line, the best way to use each method.
fn several((name, build): Method, tools: &[Definition]) -> Search {
    if name == "toolcue" {
        return methods::toolcue_several(tools);
    }
    let search = build(tools);
    Box::new(move |lines| {
        let found: Vec<Vec<usize>> = lines.lines().map(&search).collect();
        let mut turns: Vec<usize> = Vec::new();
        for tool in (0..LIMIT).flat_map(|at| found.iter().filter_map(move |f| f.get(at))) {
            if !turns.contains(tool) {
                turns.push(*tool);
            }
        }
        turns
    })
}

fn recorded(agent: &Dataset) {
    let first: Vec<&Request> = agent.requests.iter().filter(|r| r.first).collect();
    let all: Vec<&Request> = agent.requests.iter().collect();
    println!("### A recorded agent: searches that found a tool which the task needs, %\n");
    println!(
        "| Search | First search of {} tasks: in the first place | In the first 3 | All {} searches: in the first place | In the first 3 |",
        first.len(),
        all.len()
    );
    println!("|---|{}", "---:|".repeat(4));
    let row = |name: &str, search: &dyn Fn(&Request) -> Vec<usize>| {
        let cells = [(&first, 1), (&first, 3), (&all, 1), (&all, 3)]
            .map(|(requests, places)| format!("{:.1}", mean(&found(requests, search, places))));
        println!("| {name} | {} |", cells.join(" | "));
        keep(name, "recorded", found(&first, search, 3).into_iter());
    };
    let shown = |r: &Request| r.shown.clone();
    row("Its own, with an embedding model", &shown);
    for (name, build) in methods::all() {
        let search = build(&agent.tools);
        row(name, &|r| search(&r.text));
    }

    let ours = methods::toolcue(&agent.tools);
    let (a, b) = (
        found(&first, &|r| ours(&r.text), 3),
        found(&first, &shown, 3),
    );
    let gaps: Vec<f64> = a.iter().zip(&b).map(|(a, b)| a - b).collect();
    let (low, high) = interval(&gaps);
    println!(
        "\ntoolcue minus its own search, first search, first 3: {:+.1} points (95% interval {low:+.1} to {high:+.1})",
        mean(&gaps)
    );
}

/// For each search 100 when a needed tool is in the first places, or else 0.
fn found(
    requests: &[&Request],
    search: &dyn Fn(&Request) -> Vec<usize>,
    places: usize,
) -> Vec<f64> {
    let needed = |r: &Request, tool: &usize| r.needed.iter().any(|g| g.contains(tool));
    let hit = |r: &&Request| search(r).iter().take(places).any(|tool| needed(r, tool));
    requests
        .iter()
        .map(|r| if hit(r) { 100.0 } else { 0.0 })
        .collect()
}
