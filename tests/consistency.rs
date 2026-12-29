use std::collections::{BTreeMap, BTreeSet};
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
fn hidden_tools_never_decide_which_tools_are_found() {
    let mut random = Random(0x1DEA);
    for _ in 0..150 {
        let tools: Vec<Tool> = (0..30).map(|_| random.tool()).collect();
        let is_open = |server: &str, name: &str| server != "a" && name.len() % 3 != 0;
        let all: Index = tools.iter().cloned().collect();
        let open = tools
            .into_iter()
            .filter(|t| is_open(t.server_name(), t.name()));
        let open: Index = open.collect();
        for _ in 0..10 {
            let request = match random.next(2) {
                0 => random.words(5, " "),
                // The beginning of a word, which stands for the words that go on so.
                _ => WORDS[random.next(18)].chars().take(3).collect(),
            };
            let among = |found: Vec<toolcue::Hit<'_>>| -> BTreeSet<(String, String, bool)> {
                let place = |h: toolcue::Hit<'_>| (h.server.into(), h.name.into(), h.exact);
                found.into_iter().map(place).collect()
            };
            let mine = all.search_where(&request, 99, |h| is_open(h.server, h.name));
            assert_eq!(among(mine), among(open.search(&request, 99)), "{request}");
        }
    }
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
fn the_order_of_learning_changes_nothing() {
    let mut random = Random(37);
    let mut changed = 0;
    for _ in 0..20 {
        let mut tools: Vec<Tool> = (0..60).map(|_| random.tool()).collect();
        let plain: Index = tools.iter().cloned().collect();
        let mut lessons: Vec<(String, usize)> = (0..120)
            .map(|_| (random.words(6, " "), random.next(tools.len())))
            .collect();
        let requests: Vec<String> = (0..30).map(|_| random.words(8, " ")).collect();
        let mut taught = |tools: &[Tool], lessons: &[(String, usize)], first: usize| -> Index {
            let mut index = Index::new();
            let mut left = tools.to_vec();
            random.shuffle(&mut left);
            for (at, (request, tool)) in lessons.iter().enumerate() {
                if at == first {
                    index.extend(left.drain(..));
                }
                index.learn(request, tools[*tool].server_name(), tools[*tool].name());
            }
            index.extend(left);
            index
        };
        // Equal tools must be the same one, whatever order they are added in.
        let mut known = std::collections::HashSet::new();
        tools.retain(|t| known.insert((t.server_name().to_string(), t.name().to_string())));
        lessons
            .iter_mut()
            .for_each(|(_, tool)| *tool %= tools.len());
        let first = taught(&tools, &lessons, 0);
        changed += usize::from(results(&first, &requests) != results(&plain, &requests));
        for at in [30, 120] {
            let mut order: Vec<usize> = (0..lessons.len()).collect();
            Random(at as u64 + 5).shuffle(&mut order);
            let mixed: Vec<_> = order.iter().map(|at| lessons[*at].clone()).collect();
            let other = taught(&tools, &mixed, at);
            assert_eq!(results(&first, &requests), results(&other, &requests));
        }
    }
    assert_eq!(changed, 20);
}

#[test]
fn a_changed_index_equals_a_new_one() {
    let mut random = Random(23);
    let mut changed = 0;
    for _ in 0..20 {
        let mut index = Index::new();
        let mut tools: Vec<Tool> = Vec::new();
        let mut lessons: Vec<(String, Tool)> = Vec::new();
        for _ in 0..200 {
            if random.next(3) == 0 {
                let some = random.tool();
                let tool = tools.get(random.next(80)).unwrap_or(&some).clone();
                let request = random.words(6, " ");
                index.learn(&request, tool.server_name(), tool.name());
                lessons.push((request, tool));
            }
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
            if random.next(4) == 0 {
                let request = [random.words(8, " ")];
                results(&index, &request);
                suppliers(&index, &request);
            }
        }
        let requests: Vec<String> = (0..40).map(|_| random.words(8, " ")).collect();
        let mut fresh: Index = tools.into_iter().collect();
        changed += usize::from(results(&index, &requests) != results(&fresh, &requests));
        for (request, tool) in &lessons {
            fresh.learn(request, tool.server_name(), tool.name());
        }
        assert_eq!(results(&index, &requests), results(&fresh, &requests));
        assert_eq!(suppliers(&index, &requests), suppliers(&fresh, &requests));
    }
    assert!(changed > 10, "{changed}");
}

/// What a search keeps for the next one is made by the first thread that needs it.
#[test]
fn searches_at_the_same_time_give_the_same() {
    let mut random = Random(67);
    let requests: Vec<String> = (0..60).map(|_| random.words(8, " ")).collect();
    for _ in 0..10 {
        let index: Index = (0..200).map(|_| random.tool()).collect();
        let copy = index.clone();
        let expected = (results(&copy, &requests), suppliers(&copy, &requests));
        std::thread::scope(|scope| {
            for _ in 0..4 {
                scope.spawn(|| {
                    assert_eq!(results(&index, &requests), expected.0);
                    assert_eq!(suppliers(&index, &requests), expected.1);
                });
            }
        });
    }
}

#[test]
fn a_copy_goes_its_own_way() {
    let mut random = Random(71);
    let requests: Vec<String> = (0..60).map(|_| random.words(8, " ")).collect();
    let tools: Vec<Tool> = (0..80).map(|_| random.tool()).collect();
    let index: Index = tools.iter().cloned().collect();
    let before = (results(&index, &requests), suppliers(&index, &requests));
    let mut copy = index.clone();
    results(&copy, &requests);
    let more: Vec<Tool> = (0..40).map(|_| random.tool()).collect();
    copy.extend(more.iter().cloned());
    let fresh: Index = tools.into_iter().chain(more).collect();
    assert_eq!(results(&copy, &requests), results(&fresh, &requests));
    assert_eq!(suppliers(&copy, &requests), suppliers(&fresh, &requests));
    assert_ne!(results(&copy, &requests), before.0);
    assert_eq!(results(&index, &requests), before.0);
    assert_eq!(suppliers(&index, &requests), before.1);
}

/// A tool keeps its last 50 requests. The others must not count in any way.
#[test]
fn what_is_forgotten_leaves_no_trace() {
    const TOOLS: [&str; 3] = ["one", "two", "three"];
    let mut random = Random(53);
    let syllables: Vec<String> = ["b", "d", "g", "k", "l", "m"]
        .iter()
        .flat_map(|a| {
            ["ak", "em", "ol", "ub"]
                .iter()
                .map(move |b| format!("{a}{b}"))
        })
        .collect();
    let mut request = |most: usize| -> Vec<&str> {
        let count = 1 + random.next(most);
        let words = (0..count).map(|_| syllables[random.next(syllables.len())].as_str());
        let mut words: Vec<&str> = words.collect();
        words.sort_unstable();
        words.dedup();
        words
    };
    let tools = || -> Index {
        let other = Tool::new("other").description("bak dem gol");
        TOOLS
            .iter()
            .map(|name| Tool::new(*name))
            .chain([other])
            .collect()
    };
    let mut index = tools();
    let mut kept: [Vec<(Vec<&str>, usize)>; 3] = Default::default();
    for round in 0..3_000 {
        let which = round * round % 7 % 3;
        let words = request(2);
        index.learn(&words.join(" "), "", TOOLS[which]);
        let own = &mut kept[which];
        let known = own.iter().position(|(known, _)| *known == words);
        let times = known.map_or(0, |at| own.remove(at).1);
        own.push((words, times + 1));
        if own.len() > 50 {
            own.remove(0);
        }
        if round % 100 == 99 {
            let mut fresh = tools();
            for (name, own) in TOOLS.iter().zip(&kept) {
                for (words, times) in own {
                    for _ in 0..*times {
                        fresh.learn(&words.join(" "), "", name);
                    }
                }
            }
            let requests: Vec<String> = (0..20).map(|_| request(4).join(" ")).collect();
            assert_eq!(
                results(&index, &requests),
                results(&fresh, &requests),
                "{round}"
            );
        }
    }
    assert!(kept.iter().all(|own| own.len() == 50));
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
    let mut index: Index = (0..80).map(|_| random.tool()).collect();
    let mut checked = 0;
    for round in 0..400 {
        let request = random.words(6, " ");
        if round >= 200 {
            let hits = index.search(&request, 9);
            let last = hits
                .last()
                .map(|hit| (hit.server.to_string(), hit.name.to_string()));
            if let Some((server, name)) = last {
                index.learn(&random.words(6, " "), &server, &name);
            }
        }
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
    assert!(checked > 300);
}

/// Picks the tools one by one as the documentation says, without the shortcuts of the crate.
#[test]
fn each_result_is_the_best_of_those_that_are_left() {
    let mut random = Random(83);
    let mut checked = 0;
    for _ in 0..10 {
        let tools: Vec<Tool> = (0..85).map(|_| random.tool()).collect();
        let index: Index = tools.iter().cloned().collect();
        for _ in 0..30 {
            let request = random.words(9, " ");
            let hits = index.search(&request, 50);
            if hits.iter().any(|hit| hit.exact) {
                continue;
            }
            let places: BTreeSet<_> = tools.iter().map(|t| (t.server_name(), t.name())).collect();
            let mut left = Vec::new();
            for (server, name) in places {
                let mut words: BTreeMap<String, f32> = BTreeMap::new();
                for reason in index.explain(&request, server, name) {
                    *words.entry(reason.word.to_string()).or_default() += reason.score;
                }
                if !words.is_empty() {
                    left.push(((server, name), words));
                }
            }
            assert_eq!(hits.len(), left.len().min(50), "{request}");
            let mut covered: BTreeMap<String, f32> = BTreeMap::new();
            for hit in hits {
                let value = |words: &BTreeMap<String, f32>| -> f32 {
                    let done = |word| covered.get(word).copied().unwrap_or_default();
                    let fresh = words.iter().map(|(w, gain)| gain - 0.3 * gain.min(done(w)));
                    fresh.sum()
                };
                let best = left
                    .iter()
                    .map(|(_, words)| value(words))
                    .fold(0.0, f32::max);
                let at = left
                    .iter()
                    .position(|(place, _)| *place == (hit.server, hit.name));
                let (_, words) = left.swap_remove(at.unwrap());
                let close = |a: f32, b: f32| (a - b).abs() < 1e-4 * (1.0 + b);
                assert!(close(hit.score, value(&words)), "{request}: {hit:?}");
                assert!(
                    close(hit.score, best),
                    "{request}: {hit:?}, but one has {best}"
                );
                for (word, gain) in words {
                    let done = covered.entry(word).or_default();
                    *done = done.max(gain);
                }
                checked += 1;
            }
        }
    }
    assert!(checked > 5_000, "{checked}");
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
    for round in 0..2000 {
        let request = text(40);
        if round % 2 == 0 {
            index.learn(&text(30), &text(6), &text(20));
            let hits = index.search(&request, 1);
            let hit = hits
                .first()
                .map(|hit| (hit.server.to_string(), hit.name.to_string()));
            if let Some((server, name)) = hit {
                index.learn(&text(30), &server, &name);
            }
        }
        let hits = index.search(&request, 5);
        assert!(hits.len() <= 5);
        assert!(index.suppliers(&hits, 3).len() <= 3);
        for hit in &hits {
            assert!(hit.score.is_finite() && index.contains(hit.server, hit.name));
            let _ = index.explain(&request, hit.server, hit.name);
        }
    }
}
