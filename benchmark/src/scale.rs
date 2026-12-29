use crate::data::Dataset;
use std::hint::black_box;
use std::time::Instant;
use toolcue::{Index, Tool};

/// How many tools a server has here, and how many of them come back when it connects again.
const SERVER: usize = 100;

/// Tools for a large catalog. The first ones are those of the dataset. The others join the name of
/// one, the description of a second and the parameters of a third, on servers with names of their
/// own, so common words are in as large a part of the tools as in real ones.
fn tools(set: &Dataset, count: usize) -> impl Iterator<Item = Tool> + '_ {
    let own = &set.tools;
    (0..count).map(move |at| {
        let round = at / own.len();
        let pick = |step: usize| &own[(at + round * step) % own.len()];
        Tool::new(&pick(0).name)
            .server(format!("vendor{}", at / SERVER))
            .description(&pick(104_729).description)
            .schema(&pick(7919).schema)
    })
}

/// The memory of this program in MB.
fn memory() -> f64 {
    let pages = std::fs::read_to_string("/proc/self/statm").unwrap_or_default();
    let resident = pages.split(' ').nth(1).and_then(|n| n.parse::<f64>().ok());
    resident.unwrap_or(f64::NAN) * 4096.0 / 1e6
}

fn microseconds(work: impl FnOnce()) -> f64 {
    let start = Instant::now();
    work();
    start.elapsed().as_secs_f64() * 1e6
}

/// The times that 50%, 95% and 99% of the searches stay below.
fn spread(mut times: Vec<f64>) -> String {
    times.sort_by(f64::total_cmp);
    let at = |share: f64| times[((times.len() - 1) as f64 * share) as usize];
    format!("{:.0} / {:.0} / {:.0}", at(0.5), at(0.95), at(0.99))
}

pub fn report(set: &Dataset, written: &Dataset, sizes: &[usize]) {
    let lines = written.requests.iter().flat_map(|r| r.text.lines());
    let short: Vec<&str> = lines.filter(|line| !line.is_empty()).take(200).collect();
    let long: Vec<&str> = set
        .requests
        .iter()
        .take(200)
        .map(|r| r.text.as_str())
        .collect();
    println!("\n### Large catalogs, one thread, times in microseconds: 50% / 95% / 99% of the searches\n");
    println!("| Tools | Build, seconds | Memory, MB | Search, a line of a model | Search, full question | First search after a change | Replace one tool | Server with {SERVER} tools comes again |");
    println!("|---:|---:|---:|---:|---:|---:|---:|---:|");
    for &size in sizes {
        let before = memory();
        let start = Instant::now();
        let mut index: Index = tools(set, size).collect();
        let built = start.elapsed().as_secs_f64();
        assert!(
            index.len() > size * 9 / 10,
            "{} of {size} tools",
            index.len()
        );
        let timed = |index: &Index, texts: &[&str]| -> Vec<f64> {
            let each = |text: &&str| microseconds(|| drop(black_box(index.search(text, 5))));
            texts.iter().for_each(|text| {
                each(text);
            });
            (0..5).flat_map(|_| texts.iter().map(each)).collect()
        };
        let (short, long) = (timed(&index, &short), timed(&index, &long));
        let filled = memory() - before;

        let mut cold = Vec::new();
        let mut replaced = Vec::new();
        for (tool, text) in tools(set, 200.min(size)).zip(written.requests.iter().cycle()) {
            replaced.push(microseconds(|| assert!(!index.add(tool))));
            cold.push(microseconds(|| {
                drop(black_box(index.search(&text.text, 5)))
            }));
        }
        let last = (size / SERVER).max(1) - 1;
        let own: Vec<Tool> = tools(set, size).skip(last * SERVER).take(SERVER).collect();
        let again = microseconds(|| {
            index.remove_server(&format!("vendor{last}"));
            index.extend(own);
        });
        println!(
            "| {size} | {built:.1} | {filled:.0} | {} | {} | {} | {} | {again:.0} |",
            spread(short),
            spread(long),
            spread(cold),
            spread(replaced),
        );
    }
}

/// Searches a second from several threads that share one index.
pub fn threads(set: &Dataset, written: &Dataset, size: usize) {
    let index: Index = tools(set, size).collect();
    let texts: Vec<&str> = written.requests.iter().map(|r| r.text.as_str()).collect();
    println!("\n### Searches a second among {size} tools, by threads\n");
    let most = std::thread::available_parallelism().map_or(1, usize::from);
    for count in [1, most] {
        let start = Instant::now();
        std::thread::scope(|scope| {
            for _ in 0..count {
                scope.spawn(|| {
                    for text in texts.iter().cycle().take(20_000) {
                        black_box(index.search(text, 5));
                    }
                });
            }
        });
        let rate = (20_000 * count) as f64 / start.elapsed().as_secs_f64();
        println!("{count} threads: {rate:.0}");
    }
}
