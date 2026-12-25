use crate::data::Dataset;
use crate::methods::{self, Method};
use crate::score::Score;

const ROUNDS: usize = 5000;

type Pick = (&'static str, fn(&Score) -> f64);

const VIEWS: [Pick; 3] = [
    ("Every tool in the first 5", |s| s.all5),
    ("nDCG@10", |s| s.ndcg10),
    ("First place", |s| s.first),
];

pub fn report(sets: &[Dataset], against: &str) {
    let find = |name: &str| {
        methods::all()
            .into_iter()
            .find(|m| m.0 == name)
            .expect("a known method")
    };
    let (ours, other) = (find("toolcue"), find(against));
    println!("\n### Test data: toolcue minus {against}, points, with 95% intervals\n");
    println!(
        "| Dataset | Requests | {} |",
        VIEWS.map(|v| v.0).join(" | ")
    );
    println!("|---|---:|{}", "---:|".repeat(VIEWS.len()));
    for set in sets {
        let (a, b) = (each(set, ours), each(set, other));
        let cells = VIEWS.map(|(_, pick)| {
            let gaps: Vec<f64> = a
                .iter()
                .zip(&b)
                .map(|(a, b)| 100.0 * (pick(a) - pick(b)))
                .collect();
            let (low, high) = interval(&gaps);
            format!("{:+.1} ({low:+.1} to {high:+.1})", mean(&gaps))
        });
        println!(
            "| {} | {} | {} |",
            set.name,
            set.requests.len(),
            cells.join(" | ")
        );
    }
}

fn each(set: &Dataset, (_, build): Method) -> Vec<Score> {
    let search = build(&set.tools);
    set.requests
        .iter()
        .map(|r| Score::of(&search(&r.text), r))
        .collect()
}

pub fn mean(values: &[f64]) -> f64 {
    values.iter().sum::<f64>() / values.len() as f64
}

/// Paired bootstrap over the requests.
pub fn interval(gaps: &[f64]) -> (f64, f64) {
    let mut state = 0x9E37_79B9_7F4A_7C15_u64;
    let mut pick = || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        gaps[(state % gaps.len() as u64) as usize]
    };
    let mut means: Vec<f64> = (0..ROUNDS)
        .map(|_| (0..gaps.len()).map(|_| pick()).sum::<f64>() / gaps.len() as f64)
        .collect();
    means.sort_unstable_by(f64::total_cmp);
    (means[ROUNDS / 40], means[ROUNDS - 1 - ROUNDS / 40])
}
