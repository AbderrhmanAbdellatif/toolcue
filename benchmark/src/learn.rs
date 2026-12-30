//! What a search gains when the index learned from earlier requests.
//!
//! One half of the requests of a set, drawn by lot, was answered before. The other half is new.

use crate::data::{Dataset, Definition, Request};
use crate::methods::{self, LIMIT};
use crate::score::Score;
use crate::speed::median;
use std::collections::{HashMap, HashSet};
use std::hint::black_box;
use std::time::Instant;
use toolcue::Index;

const DRAWS: u64 = 10;
/// How many results a search is asked for, as by an agent. What a way of learning does to the last
/// place would not show in the first five of a longer list.
const SHOWN: usize = 5;
/// What part of the earlier requests the index learned from.
const PARTS: [f64; 3] = [0.1, 0.5, 1.0];

/// What the index hears about an earlier request.
#[derive(Clone, Copy, PartialEq)]
enum Teacher {
    Nothing,
    /// Every tool that was needed.
    Right,
    /// The same, but one lesson in five names a tool that was drawn by lot.
    Noisy,
    /// Only those needed tools that a search itself had in the first five at that time.
    Shown,
    /// The same, and the first result when no needed tool was there.
    Careless,
    /// Nothing, but the request goes into the descriptions of the tools that it needed.
    Description,
}

const TEACHERS: [(&str, Teacher); 6] = [
    ("Nothing learned", Teacher::Nothing),
    ("Every needed tool", Teacher::Right),
    ("The same, one lesson in five wrong", Teacher::Noisy),
    ("Needed tools that the search itself found", Teacher::Shown),
    ("The same, or else its first result", Teacher::Careless),
    (
        "Every needed tool, added to its description",
        Teacher::Description,
    ),
];

/// Requests with every needed tool in the first five, of all requests, of those that need a
/// tool which an earlier one needed too, and of those with new tools only.
#[derive(Clone, Copy, Default)]
struct Found {
    found: [f64; 3],
    of: [f64; 3],
}

impl Found {
    fn count(&mut self, kind: usize, found: f64) {
        for at in [0, kind] {
            self.found[at] += found;
            self.of[at] += 1.0;
        }
    }

    fn percent(&self, kind: usize) -> f64 {
        100.0 * self.found[kind] / self.of[kind]
    }
}

struct Lot(u64);

impl Lot {
    fn below(&mut self, count: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % count as u64) as usize
    }
}

type Place = (String, String);

struct Bench<'a> {
    tools: &'a [Definition],
    places: Vec<Place>,
    at: HashMap<Place, usize>,
    plain: Index,
}

impl<'a> Bench<'a> {
    fn new(tools: &'a [Definition]) -> Self {
        let servers = methods::servers(tools);
        let names = tools.iter().map(|t| t.name.clone());
        let places: Vec<Place> = servers.into_iter().zip(names).collect();
        let at = places.iter().cloned().zip(0..).collect();
        let plain = methods::build(tools);
        Bench {
            tools,
            places,
            at,
            plain,
        }
    }

    fn search(&self, index: &Index, request: &str, limit: usize) -> Vec<usize> {
        let place = |hit: &toolcue::Hit| (hit.server.to_string(), hit.name.to_string());
        let hits = index.search(request, limit);
        hits.iter().map(|hit| self.at[&place(hit)]).collect()
    }

    fn taught(&self, past: &[&Request], teacher: Teacher, lot: &mut Lot) -> Index {
        if teacher == Teacher::Description {
            return self.described(past);
        }
        let mut index = self.plain.clone();
        for request in past {
            let mut tools: Vec<usize> = match teacher {
                Teacher::Nothing | Teacher::Description => Vec::new(),
                Teacher::Right => request.needed.iter().map(|g| g[0]).collect(),
                Teacher::Noisy => {
                    let mut heard = |right: usize| match lot.below(5) {
                        0 => lot.below(self.tools.len()),
                        _ => right,
                    };
                    request.needed.iter().map(|g| heard(g[0])).collect()
                }
                Teacher::Shown | Teacher::Careless => {
                    let shown = self.search(&index, &request.text, SHOWN);
                    let mut right = shown.clone();
                    right.retain(|tool| request.needed.iter().any(|g| g.contains(tool)));
                    if right.is_empty() && teacher == Teacher::Careless {
                        right.extend(shown.first());
                    }
                    right
                }
            };
            tools.dedup();
            for tool in tools {
                let (server, name) = &self.places[tool];
                index.learn(&request.text, server, name);
            }
        }
        index
    }

    fn described(&self, past: &[&Request]) -> Index {
        let mut texts: Vec<String> = self.tools.iter().map(|t| t.description.clone()).collect();
        for request in past {
            for needed in &request.needed {
                texts[needed[0]] += "\n";
                texts[needed[0]] += &request.text;
            }
        }
        let tools = self.places.iter().zip(self.tools).zip(texts);
        tools
            .map(|(((server, name), tool), text)| {
                toolcue::Tool::new(name)
                    .server(server)
                    .description(text)
                    .schema(&tool.schema)
            })
            .collect()
    }

    fn score<'r>(
        &self,
        index: &Index,
        past: &[&Request],
        new: impl Iterator<Item = &'r Request>,
    ) -> Found {
        let needed = |r: &&Request| -> Vec<usize> { r.needed.iter().map(|g| g[0]).collect() };
        let known: HashSet<usize> = past.iter().flat_map(needed).collect();
        let mut found = Found::default();
        for request in new {
            let ranking = self.search(index, &request.text, SHOWN);
            let old = request.needed.iter().flatten().any(|t| known.contains(t));
            found.count(if old { 1 } else { 2 }, Score::of(&ranking, request).all5);
        }
        found
    }
}

/// The mean of some draws, with this teacher and this part of the earlier half.
fn measure(set: &Dataset, bench: &Bench, teacher: Teacher, part: f64) -> Found {
    let mut sum = Found::default();
    for draw in 1..=DRAWS {
        let mut lot = Lot(draw * 7919 + 13);
        let mut requests: Vec<&Request> = set.requests.iter().collect();
        for i in (1..requests.len()).rev() {
            requests.swap(i, lot.below(i + 1));
        }
        let (past, new) = requests.split_at(requests.len() / 2);
        let past = &past[..(past.len() as f64 * part).round() as usize];
        let index = bench.taught(past, teacher, &mut lot);
        let one = bench.score(&index, past, new.iter().copied());
        for kind in 0..3 {
            sum.found[kind] += one.found[kind];
            sum.of[kind] += one.of[kind];
        }
    }
    sum
}

pub fn report(test: &[Dataset], languages: &[Dataset], split: &Dataset) {
    let sets: Vec<(&Dataset, Bench)> = test
        .iter()
        .chain(languages)
        .map(|set| (set, Bench::new(&set.tools)))
        .collect();
    println!("### After learning from a part of the earlier half, every needed tool in the first 5, % of requests\n");
    println!("| Dataset | Earlier requests | Nothing | 10% | 50% | All | With a tool that was used before | | Only new tools | |");
    println!("|---|{}", "---:|".repeat(9));
    let mut rows: Vec<Vec<f64>> = Vec::new();
    for (set, bench) in &sets {
        let nothing = measure(set, bench, Teacher::Nothing, 1.0);
        let after = PARTS.map(|part| measure(set, bench, Teacher::Right, part));
        let mut row = vec![nothing.percent(0)];
        row.extend(after.iter().map(|found| found.percent(0)));
        for kind in [1, 2] {
            row.extend([nothing.percent(kind), after[2].percent(kind)]);
        }
        println!(
            "| {} | {} | {} |",
            set.name,
            set.requests.len() / 2,
            cells(&row)
        );
        rows.push(row);
    }
    println!(
        "| Mean of the first {} | | {} |",
        test.len(),
        cells(&mean(&rows[..test.len()]))
    );

    println!(
        "\n### By what the index learned, means of the {} test sets\n",
        test.len()
    );
    println!("| Learned | All | With a tool that was used before | Only new tools |\n|---|---:|---:|---:|");
    for (name, teacher) in TEACHERS {
        let rows: Vec<Vec<f64>> = sets[..test.len()]
            .iter()
            .map(|(set, bench)| {
                let found = measure(set, bench, teacher, 1.0);
                [0, 1, 2].map(|kind| found.percent(kind)).to_vec()
            })
            .collect();
        println!("| {name} | {} |", cells(&mean(&rows)));
    }

    let past: Vec<&Request> = split.past.iter().collect();
    println!(
        "\n### {}: {} tools, {} earlier requests, {} new ones\n",
        split.name,
        split.tools.len(),
        past.len(),
        split.requests.len()
    );
    println!("| Learned | All | Tool in the same script | Tool in another script | With a tool that was used before | Only new tools |");
    println!("|---|{}", "---:|".repeat(5));
    let bench = Bench::new(&split.tools);
    for (name, teacher) in TEACHERS {
        let index = bench.taught(&past, teacher, &mut Lot(13));
        let all = bench.score(&index, &past, split.requests.iter());
        let by_script = [false, true].map(|other| {
            let new = split.requests.iter().filter(|r| r.other_script == other);
            bench.score(&index, &past, new).percent(0)
        });
        let row = [
            all.percent(0),
            by_script[0],
            by_script[1],
            all.percent(1),
            all.percent(2),
        ];
        println!("| {name} | {} |", cells(&row));
    }
    speed(&bench, split);
}

/// How long a search takes after so many lessons, and the last ones of them.
fn speed(bench: &Bench, set: &Dataset) {
    println!(
        "\n### Speed among {} tools, microseconds, one thread\n",
        set.tools.len()
    );
    println!("| Learned | Search, full question, median | Learn one request, mean |");
    println!("|---:|---:|---:|");
    let requests = &set.requests[..50];
    for count in [0, 200, 1_000, 5_000, set.past.len()] {
        let mut index = bench.plain.clone();
        let mut learn = |requests: &[Request]| {
            let start = Instant::now();
            for request in requests {
                let (server, name) = &bench.places[request.needed[0][0]];
                index.learn(&request.text, server, name);
            }
            start.elapsed().as_secs_f64() * 1e6 / requests.len() as f64
        };
        let (first, last) = set.past[..count].split_at(count.saturating_sub(200));
        learn(first);
        let lesson = learn(last);
        let search = median(25, || {
            for request in requests {
                black_box(index.search(&request.text, LIMIT));
            }
        });
        println!("| {count} | {} |", cells(&[search / 50.0, lesson]));
    }
}

/// Column by column, without the sets that have no such request.
fn mean(rows: &[Vec<f64>]) -> Vec<f64> {
    (0..rows[0].len())
        .map(|at| {
            let known: Vec<f64> = rows
                .iter()
                .map(|r| r[at])
                .filter(|x| x.is_finite())
                .collect();
            known.iter().sum::<f64>() / known.len() as f64
        })
        .collect()
}

fn cells(row: &[f64]) -> String {
    let cell = |value: &f64| match value.is_finite() {
        true => format!("{value:.1}"),
        false => "–".to_string(),
    };
    row.iter().map(cell).collect::<Vec<_>>().join(" | ")
}
