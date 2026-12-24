use toolcue::{Index, Tool};

const WORDS: &[&str] = &[
    "get",
    "create",
    "delete",
    "list",
    "update",
    "weather",
    "event",
    "calendar",
    "file",
    "user",
    "message",
    "issue",
    "repository",
    "search",
    "flight",
    "price",
    "stock",
    "convert",
    "image",
    "translate",
    "city",
    "date",
    "HTTPServer",
    "sha256",
    "données",
    "天气",
    "طقس",
    "الطقس",
    "احسب",
    "حساب",
    "the",
    "of",
];

struct Random(u64);

impl Random {
    fn next(&mut self, below: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % below as u64) as usize
    }

    fn words(&mut self, most: usize, joint: &str) -> String {
        let count = 1 + self.next(most);
        let words: Vec<&str> = (0..count).map(|_| WORDS[self.next(WORDS.len())]).collect();
        words.join(joint)
    }

    fn tool(&mut self) -> Tool {
        let joint = ["_", "-", ""][self.next(3)];
        let mut tool = Tool::new(self.words(3, joint))
            .server(["", "a", "b_c"][self.next(3)])
            .description(self.words(12, " "));
        for _ in 0..self.next(4) {
            tool = match self.next(2) {
                0 => tool.param(self.words(1, "") + "_id", self.words(6, " ")),
                _ => tool.param(self.words(2, "_"), self.words(6, " ")),
            };
            if self.next(2) == 0 {
                tool = tool.required();
            }
            if self.next(2) == 0 {
                tool = tool.values([self.words(1, ""), self.words(2, " ")]);
            }
        }
        if self.next(3) == 0 {
            tool = tool.returns(self.words(2, "[].") + "_id");
        }
        tool
    }

    fn shuffle<T>(&mut self, items: &mut [T]) {
        for i in (1..items.len()).rev() {
            items.swap(i, self.next(i + 1));
        }
    }
}

fn results(index: &Index, requests: &[String]) -> Vec<(String, String, u32, bool)> {
    requests
        .iter()
        .flat_map(|r| index.search(r, 7))
        .map(|h| (h.server.into(), h.name.into(), h.score.to_bits(), h.exact))
        .collect()
}

/// The suppliers of every tool that these requests find.
fn suppliers(index: &Index, requests: &[String]) -> Vec<String> {
    requests
        .iter()
        .flat_map(|r| index.suppliers(&index.search(r, 7), 7))
        .map(|supplier| format!("{supplier:?}"))
        .collect()
}

#[test]
fn the_order_of_insertion_changes_nothing() {
    let mut random = Random(11);
    let mut supplied = 0;
    for _ in 0..20 {
        let unique: Index = (0..60).map(|_| random.tool()).collect();
        assert!(unique.len() > 30);
        let mut tools: Vec<Tool> = Vec::new();
        while tools.len() < 60 {
            let tool = random.tool();
            if !tools
                .iter()
                .any(|t| t.name() == tool.name() && t.server_name() == tool.server_name())
            {
                tools.push(tool);
            }
        }
        let requests: Vec<String> = (0..30).map(|_| random.words(8, " ")).collect();
        let first: Index = tools.iter().cloned().collect();
        supplied += suppliers(&first, &requests).len();
        for _ in 0..3 {
            random.shuffle(&mut tools);
            let other: Index = tools.iter().cloned().collect();
            assert_eq!(results(&first, &requests), results(&other, &requests));
            assert_eq!(suppliers(&first, &requests), suppliers(&other, &requests));
        }
    }
    assert!(supplied > 300, "{supplied}");
}

#[test]
fn a_changed_index_equals_a_new_one() {
    let mut random = Random(23);
    for _ in 0..20 {
        let mut index = Index::new();
        let mut tools: Vec<Tool> = Vec::new();
        for _ in 0..200 {
            if random.next(3) == 0 && !tools.is_empty() {
                let gone = tools.swap_remove(random.next(tools.len()));
                assert!(index.remove(gone.server_name(), gone.name()));
            } else {
                let tool = random.tool();
                let known = tools
                    .iter()
                    .position(|t| t.name() == tool.name() && t.server_name() == tool.server_name());
                assert_eq!(index.add(tool.clone()), known.is_none());
                match known {
                    Some(at) => tools[at] = tool,
                    None => tools.push(tool),
                }
            }
            assert_eq!(index.len(), tools.len());
        }
        let requests: Vec<String> = (0..40).map(|_| random.words(8, " ")).collect();
        let fresh: Index = tools.into_iter().collect();
        assert_eq!(results(&index, &requests), results(&fresh, &requests));
        assert_eq!(suppliers(&index, &requests), suppliers(&fresh, &requests));
    }
}

#[test]
fn an_emptied_index_is_like_a_new_one() {
    let mut random = Random(5);
    let mut index: Index = (0..50).map(|_| random.tool()).collect();
    for server in ["", "a", "b_c"] {
        index.remove_server(server);
    }
    assert!(index.is_empty());
    assert_eq!(format!("{index:?}"), format!("{:?}", Index::new()));
}

#[test]
fn reasons_add_up_to_the_score() {
    let mut random = Random(37);
    let index: Index = (0..80).map(|_| random.tool()).collect();
    let mut checked = 0;
    for _ in 0..200 {
        let request = random.words(6, " ");
        if let Some(hit) = index.search(&request, 1).first() {
            let sum: f32 = index
                .explain(&request, hit.server, hit.name)
                .iter()
                .map(|r| r.score)
                .sum();
            assert!(
                (sum - hit.score).abs() <= 1e-3 * sum.max(1.0),
                "{request}: {sum} {hit:?}"
            );
            checked += 1;
        }
    }
    assert!(checked > 100);
}

#[test]
fn a_very_long_word_does_not_stop_the_search() {
    let index: Index = ["send_email", "read_file"]
        .into_iter()
        .map(Tool::new)
        .collect();
    let request = format!("email {} to me", "acgt".repeat(250_000));
    assert_eq!(index.search(&request, 5)[0].name, "send_email");
}

#[test]
fn a_very_long_name_is_read_in_part() {
    let mut index: Index = [Tool::new("list_users")].into_iter().collect();
    index.add(Tool::new("get_".to_string() + &"user_".repeat(50_000)));
    assert_eq!(index.search("list users", 1)[0].name, "list_users");
}

#[test]
fn any_text_is_safe() {
    let mut random = Random(91);
    let pool: Vec<char> = "aZ9_-. :/\\\"'\n\t\0éİıßæ漢かな한글ًـأى٣۴🙂\u{301}\u{200B}\u{10FFFF}ǅﬁ"
        .chars()
        .collect();
    let mut text = |most: usize| -> String {
        let count = random.next(most);
        (0..count).map(|_| pool[random.next(pool.len())]).collect()
    };
    let mut index = Index::new();
    for _ in 0..300 {
        index.add(
            Tool::new(text(20))
                .server(text(6))
                .title(text(10))
                .description(text(60))
                .param(text(10), text(20))
                .values([text(8)])
                .param(text(6) + "Id", text(40))
                .required()
                .returns(text(12)),
        );
    }
    for _ in 0..2000 {
        let request = text(40);
        let hits = index.search(&request, 5);
        assert!(hits.len() <= 5);
        assert!(index.suppliers(&hits, 3).len() <= 3);
        for hit in &hits {
            assert!(hit.score.is_finite() && index.contains(hit.server, hit.name));
            let _ = index.explain(&request, hit.server, hit.name);
        }
    }
}
