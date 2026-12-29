mod agent;
mod compare;
mod data;
mod learn;
mod methods;
mod names;
mod ported;
mod scale;
mod score;
mod speed;

use data::Dataset;
use score::Score;
use std::path::PathBuf;
use std::time::Instant;

const TUNING: &[&str] = &[
    "bfcl_written",
    "seal_dev",
    "metatool_single",
    "toolret_apigen",
];
/// The first six share nothing with the tuning data. The last three bring new
/// requests for tools that the tuning data also uses.
const TEST: &[&str] = &[
    "ots_mcp_1k",
    "livemcpbench",
    "toolret_toolbench",
    "toolret_apibank",
    "toolret_toolink",
    "toolret_gorilla",
    "bfcl_live",
    "seal_test",
    "metatool_multi",
];
const NEW_TOOLS: usize = 6;
/// Requests as searches that a model wrote for them.
const WRITTEN: &[&str] = &[
    "ots_mcp_1k_searches",
    "livemcpbench_searches",
    "itc_all_searches",
];
/// Requests and descriptions in Chinese and in Arabic.
const LANGUAGES: &[&str] = &["acebench_zh", "itc_zh", "arabic_test"];

type View = (&'static str, fn(&Score) -> f64);

const VIEWS: &[View] = &[
    ("every needed tool in the first 5, % of requests", |s| {
        s.all5
    }),
    ("nDCG@10", |s| s.ndcg10),
    ("a needed tool in first place, % of requests", |s| s.first),
];

fn main() {
    let folder = std::env::args().nth(1).unwrap_or_else(|| "data".into());
    if std::env::args().nth(2).as_deref() == Some("ported") {
        return ported::print(&folder);
    }
    let read = |names: &[&str]| -> Vec<Dataset> {
        let path = |name: &&str| PathBuf::from(&folder).join(format!("{name}.json"));
        names.iter().map(|n| Dataset::read(&path(n))).collect()
    };
    match std::env::args().nth(2).as_deref() {
        Some("learn") => {
            return learn::report(&read(TEST), &read(LANGUAGES), &read(&["itc_all"])[0])
        }
        Some("agent") => {
            return agent::report(&read(&["livemcp_agent"])[0], &read(WRITTEN), &VIEWS[..2])
        }
        Some("speed") => {
            let sets = read(&["ots_mcp_1k", "toolret_toolbench"]);
            speed::first_results(&sets, &read(&WRITTEN[..1])[0]);
            return speed::report(&sets[1]);
        }
        Some("scale") => {
            let sizes = std::env::args()
                .nth(3)
                .unwrap_or("1000,10000,100000,1000000".into());
            let sizes: Vec<usize> = sizes.split(',').filter_map(|n| n.parse().ok()).collect();
            let sets = read(&["toolret_toolbench", "ots_mcp_1k_searches"]);
            scale::report(&sets[0], &sets[1], &sizes);
            return scale::threads(&sets[0], &sets[1], 10_000);
        }
        _ => {}
    }
    for (title, names) in [
        ("Tuning data", TUNING),
        ("Test data", TEST),
        ("Other languages", LANGUAGES),
    ] {
        let sets = read(names);
        assert!(sets.iter().all(|s| s.tuning == (title == "Tuning data")));
        let new_tools = if title == "Test data" { NEW_TOOLS } else { 0 };
        report(title, &sets, new_tools, VIEWS);
        if new_tools > 0 {
            compare::report(&sets, "Codex, function tools");
        }
        let find = |name: &str| sets.iter().find(|s| s.name == name);
        if let Some(servers) = find("livemcpbench") {
            names::report(servers);
            names::context(servers);
        }
        if let Some(largest) = find("toolret_toolbench") {
            speed::report(largest);
        }
        if new_tools > 0 {
            let short: Vec<Dataset> = sets.into_iter().map(Dataset::without_fillers).collect();
            let title = "Test data without filler words";
            report(title, &short, new_tools, &VIEWS[..1]);
        }
    }
}

fn report(title: &str, sets: &[Dataset], new_tools: usize, views: &[View]) {
    let results: Vec<(&str, Vec<Score>, f64)> = methods::all()
        .into_iter()
        .map(|(name, build)| {
            let mut seconds = 0.0;
            let mut searches = 0;
            let scores = sets
                .iter()
                .map(|set| {
                    let search = build(&set.tools);
                    let start = Instant::now();
                    let found: Vec<Vec<usize>> =
                        set.requests.iter().map(|r| search(&r.text)).collect();
                    seconds += start.elapsed().as_secs_f64();
                    searches += set.requests.len();
                    Score::mean(&found, &set.requests)
                })
                .collect();
            (name, scores, seconds * 1e6 / searches as f64)
        })
        .collect();
    for (label, pick) in views {
        println!("\n### {title}: {label}\n");
        let heads: Vec<&str> = sets.iter().map(|s| s.name.as_str()).collect();
        let mean = |scores: &[Score]| scores.iter().map(pick).sum::<f64>() / scores.len() as f64;
        let first_mean = if new_tools > 0 {
            format!("Mean of the first {new_tools} | ")
        } else {
            String::new()
        };
        println!("| Method | {} | {first_mean}Mean |", heads.join(" | "));
        println!(
            "|---|{}",
            "---:|".repeat(sets.len() + 1 + usize::from(new_tools > 0))
        );
        for (name, scores, _) in &results {
            let mut cells: Vec<String> = scores.iter().map(|s| format!("{:.1}", pick(s))).collect();
            if new_tools > 0 {
                cells.push(format!("{:.1}", mean(&scores[..new_tools])));
            }
            cells.push(format!("{:.1}", mean(scores)));
            println!("| {name} | {} |", cells.join(" | "));
        }
    }
    println!("\n### {title}: mean time per search\n\n| Method | Microseconds |\n|---|---:|");
    for (name, _, micros) in &results {
        println!("| {name} | {micros:.0} |");
    }
}
