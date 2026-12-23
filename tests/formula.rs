//! Recomputes scores from hand-split words, apart from the code of the crate.

use toolcue::{Index, Tool, Weights};

const FIELDS: usize = 6;
const LENGTH_EFFECT: [f64; FIELDS] = [0.5, 0.5, 0.75, 0.5, 0.75, 0.5];
const WEIGHTS: [f64; FIELDS] = [1.5, 1.0, 1.0, 0.5, 0.5, 1.0];

type Split = [Vec<Vec<&'static str>>; FIELDS];

struct Sample {
    name: &'static str,
    tool: Tool,
    split: Split,
}

fn samples() -> Vec<Sample> {
    vec![
        Sample {
            name: "send_report",
            tool: Tool::new("send_report")
                .server("office")
                .description("Send the weekly report to a sales team. The report is a file.")
                .param("team_name", "Name of the team that gets the report")
                .param("format", "File format")
                .values(["pdf", "text file"]),
            split: [
                vec![vec!["send", "report"]],
                vec![vec!["offic"]],
                vec![vec![
                    "send", "week", "report", "sale", "team", "report", "file",
                ]],
                vec![vec!["team", "nam"], vec!["format"]],
                vec![vec!["nam", "team", "get", "report"], vec!["file", "format"]],
                vec![vec!["pdf"], vec!["text", "file"]],
            ],
        },
        Sample {
            name: "read_report",
            tool: Tool::new("read_report")
                .title("Report reader")
                .description("Read a report."),
            split: [
                vec![vec!["read", "report"], vec!["report", "read"]],
                vec![],
                vec![vec!["read", "report"]],
                vec![],
                vec![],
                vec![],
            ],
        },
        Sample {
            name: "send_message",
            tool: Tool::new("send_message")
                .server("chat_app")
                .description("Send a text to a team."),
            split: [
                vec![vec!["send", "message"]],
                vec![vec!["chat", "app"]],
                vec![vec!["send", "text", "team"]],
                vec![],
                vec![],
                vec![],
            ],
        },
        Sample {
            name: "list_teams",
            tool: Tool::new("list_teams").description("List every team and its sales."),
            split: [
                vec![vec!["list", "team"]],
                vec![],
                vec![vec!["list", "every", "team", "sale"]],
                vec![],
                vec![],
                vec![],
            ],
        },
    ]
}

fn count(split: &Split, field: usize, words: &[&str]) -> f64 {
    split[field]
        .iter()
        .flat_map(|text| text.windows(words.len()))
        .filter(|window| *window == words)
        .count() as f64
}

fn length(split: &Split, field: usize) -> f64 {
    split[field].iter().map(Vec::len).sum::<usize>() as f64
}

fn gain(all: &[Sample], one: &Sample, words: &[&str]) -> f64 {
    let n = all.len() as f64;
    let with = all
        .iter()
        .filter(|s| (0..FIELDS).any(|f| count(&s.split, f, words) > 0.0))
        .count() as f64;
    let rarity = (1.0 + (n - with + 0.5) / (with + 0.5)).ln();
    let sum: f64 = (0..FIELDS)
        .map(|f| {
            let average = all.iter().map(|s| length(&s.split, f)).sum::<f64>() / n;
            let relative = length(&one.split, f) / average.max(1.0);
            let effect = LENGTH_EFFECT[f];
            WEIGHTS[f] * count(&one.split, f, words) / (1.0 - effect + effect * relative)
        })
        .sum();
    let weight = if words.len() == 2 { 0.4 } else { 1.0 };
    weight * rarity * 2.6 * sum / (1.6 + sum)
}

fn check(request: &str, clues: &[&[&str]]) {
    let samples = samples();
    let index: Index = samples.iter().map(|s| s.tool.clone()).collect();
    let mut left: Vec<(&str, Vec<f64>)> = samples
        .iter()
        .map(|s| {
            (
                s.name,
                clues
                    .iter()
                    .map(|c| gain(&samples, s, c))
                    .collect::<Vec<_>>(),
            )
        })
        .filter(|(_, gains)| gains.iter().sum::<f64>() > 0.0)
        .collect();
    let mut covered = vec![0.0_f64; clues.len()];
    let hits = index.search(request, 10);
    assert_eq!(hits.len(), left.len(), "{request}");
    for hit in hits {
        let value = |gains: &[f64]| -> f64 {
            gains
                .iter()
                .zip(&covered)
                .map(|(g, c)| g - 0.3 * g.min(*c))
                .sum()
        };
        let best = (0..left.len())
            .max_by(|a, b| value(&left[*a].1).total_cmp(&value(&left[*b].1)))
            .unwrap();
        let (name, gains) = left.remove(best);
        let expected = value(&gains);
        assert_eq!(hit.name, name, "{request}");
        assert!(
            (f64::from(hit.score) - expected).abs() < 1e-4,
            "{request}: {hit:?} {expected}"
        );
        for (done, gain) in covered.iter_mut().zip(gains) {
            *done = done.max(gain);
        }
    }
}

#[test]
fn scores_follow_the_documented_formula() {
    check("report", &[&["report"]]);
    check(
        "the weekly reports",
        &[&["week"], &["week", "report"], &["report"]],
    );
    check(
        "file format",
        &[&["file"], &["file", "format"], &["format"]],
    );
    check(
        "Send a text to the sales team",
        &[
            &["send"],
            &["send", "text"],
            &["text"],
            &["text", "sale"],
            &["sale"],
            &["sale", "team"],
            &["team"],
        ],
    );
    check(
        "read text, read text",
        &[&["read"], &["read", "text"], &["text"], &["text", "read"]],
    );
    check(
        "chat app office",
        &[
            &["chat"],
            &["chat", "app"],
            &["app"],
            &["app", "offic"],
            &["offic"],
        ],
    );
}

#[test]
fn an_unknown_word_counts_less_the_more_it_differs() {
    let index: Index = [
        Tool::new("alpha").description("configuration"),
        Tool::new("beta").description("weather"),
    ]
    .into_iter()
    .collect();
    let full = index.search("configuration", 1)[0].score;
    let part = index.search("config", 1)[0].score;
    let stem = "configurat";
    let expected = full * 0.6 * "config".len() as f32 / stem.len() as f32;
    assert!((part - expected).abs() < 1e-4, "{part} {expected}");
}

#[test]
fn default_weights_are_the_documented_ones() {
    let w = Weights::default();
    let all = [
        w.name,
        w.server,
        w.description,
        w.param_names,
        w.param_descriptions,
        w.param_values,
    ];
    assert_eq!(all.map(f64::from), WEIGHTS);
}
