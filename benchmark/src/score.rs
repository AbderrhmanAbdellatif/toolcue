use crate::data::Request;

#[derive(Clone, Copy, Default)]
pub struct Score {
    pub first: f64,
    pub all5: f64,
    pub ndcg10: f64,
}

impl Score {
    pub fn of(ranking: &[usize], request: &Request) -> Score {
        let mut open: Vec<&Vec<usize>> = request.needed.iter().collect();
        let mut ranks = Vec::new();
        for (rank, tool) in ranking.iter().enumerate() {
            if let Some(at) = open.iter().position(|g| g.contains(tool)) {
                open.remove(at);
                ranks.push(rank);
            }
        }
        let needed = request.needed.len();
        let gain = |rank: usize| 1.0 / ((rank + 2) as f64).log2();
        let ideal: f64 = (0..needed.min(10)).map(gain).sum();
        Score {
            first: f64::from(u8::from(ranks.first() == Some(&0))),
            all5: f64::from(u8::from(ranks.iter().filter(|r| **r < 5).count() == needed)),
            ndcg10: ranks
                .iter()
                .filter(|r| **r < 10)
                .map(|r| gain(*r))
                .sum::<f64>()
                / ideal,
        }
    }

    pub fn mean(rankings: &[Vec<usize>], requests: &[Request]) -> Score {
        let mut total = Score::default();
        for (ranking, request) in rankings.iter().zip(requests) {
            let one = Score::of(ranking, request);
            total.first += one.first;
            total.all5 += one.all5;
            total.ndcg10 += one.ndcg10;
        }
        let scale = 100.0 / requests.len() as f64;
        Score {
            first: total.first * scale,
            all5: total.all5 * scale,
            ndcg10: total.ndcg10 * scale,
        }
    }
}
