use super::{Index, Ranker, SATURATION};
use crate::text;
use std::collections::{HashMap, HashSet};

/// How many requests are kept for one tool. More of them add nothing, but take time.
const MOST_PER_TOOL: usize = 50;
/// How many requests are kept in all, so that servers that come and go do not fill the memory.
const MOST: usize = 20_000;
/// How many words of a request count, for requests that hold a whole document.
const MOST_WORDS: usize = 100;
/// This many equal requests make a tool half as good as one whose definition says every word.
const HALF: f32 = 2.0;
/// A tool gets the higher of its two scores, from its definition and from its requests, and this
/// part of the lower one. So the definition decides between tools that answered the same.
const LOWER_SCORE: f32 = 0.1;
/// A request that shares less than one part in so many with a new one says nothing about it.
const LEAST_SHARE: u64 = 32;
/// Weights and likenesses are whole numbers of these parts, so that their sums are exact and
/// the order of learning never shows.
const WEIGHT_UNIT: f32 = 1024.0;
const LIKENESS_UNIT: f64 = 1_048_576.0;

/// A request that a tool answered.
#[derive(Clone, Default)]
struct Lesson {
    tool: usize,
    /// Its words, in the order of their numbers. None when the request is forgotten.
    words: Vec<u32>,
    times: u16,
    last: u64,
}

/// A tool that answered a request.
#[derive(Clone)]
struct Taught {
    server: String,
    name: String,
    /// Where it stands in the index, while it is there.
    slot: Option<u32>,
    lessons: Vec<usize>,
}

/// A word of these requests.
#[derive(Clone)]
struct Word {
    text: String,
    lessons: Vec<usize>,
    /// How many tools of the index answered a request that has the word.
    tools: usize,
}

/// Things with numbers. The number of a thing that is gone goes to the next new one.
#[derive(Clone)]
struct Numbered<T> {
    things: Vec<T>,
    free: Vec<usize>,
}

impl<T> Default for Numbered<T> {
    fn default() -> Self {
        Numbered {
            things: Vec::new(),
            free: Vec::new(),
        }
    }
}

impl<T> Numbered<T> {
    fn add(&mut self, thing: T) -> usize {
        if let Some(number) = self.free.pop() {
            self.things[number] = thing;
            return number;
        }
        self.things.push(thing);
        self.things.len() - 1
    }
}

/// The requests that tools answered.
///
/// They stay when a tool is removed, because a server that connects again brings it back.
#[derive(Clone, Default)]
pub(super) struct Lessons {
    lessons: Numbered<Lesson>,
    tools: Numbered<Taught>,
    words: Numbered<Word>,
    places: HashMap<String, HashMap<String, usize>>,
    vocabulary: HashMap<String, u32>,
    time: u64,
}

impl Lessons {
    /// Notes that a tool has come into the index, or has left it.
    pub(super) fn moved(&mut self, server: &str, name: &str, slot: Option<u32>) {
        let place = self.places.get(server).and_then(|names| names.get(name));
        let Some(tool) = place.map(|place| &mut self.tools.things[*place]) else {
            return;
        };
        tool.slot = slot;
        let lessons = tool.lessons.iter().map(|at| &self.lessons.things[*at]);
        let words: HashSet<u32> = lessons.flat_map(|l| l.words.iter().copied()).collect();
        for word in words {
            let tools = &mut self.words.things[word as usize].tools;
            match slot {
                Some(_) => *tools += 1,
                None => *tools -= 1,
            }
        }
    }

    fn add(&mut self, server: &str, name: &str, slot: Option<u32>, words: &[String]) {
        self.time += 1;
        let tool = self.tool(server, name, slot);
        let mut words: Vec<u32> = words.iter().map(|word| self.word(word)).collect();
        words.sort_unstable();
        let mut own = self.tools.things[tool].lessons.iter();
        if let Some(&known) = own.find(|at| self.lessons.things[**at].words == words) {
            let lesson = &mut self.lessons.things[known];
            lesson.times = lesson.times.saturating_add(1);
            lesson.last = self.time;
            return;
        }
        let new = self.lessons.add(Lesson {
            tool,
            words: words.clone(),
            times: 1,
            last: self.time,
        });
        for word in words {
            let counts = slot.is_some() && !self.tells(tool, word);
            let word = &mut self.words.things[word as usize];
            word.tools += usize::from(counts);
            word.lessons.push(new);
        }
        self.tools.things[tool].lessons.push(new);

        let age = |lesson: &usize| self.lessons.things[*lesson].last;
        if self.tools.things[tool].lessons.len() > MOST_PER_TOOL {
            let own = self.tools.things[tool].lessons.iter().copied();
            self.forget(own.min_by_key(age).unwrap_or(new));
        } else if self.lessons.things.len() > MOST {
            let known = |lesson: &usize| !self.lessons.things[*lesson].words.is_empty();
            let all = (0..self.lessons.things.len()).filter(known);
            self.forget(all.min_by_key(age).unwrap_or(new));
        }
    }

    fn tool(&mut self, server: &str, name: &str, slot: Option<u32>) -> usize {
        let names = self.places.entry(server.to_string()).or_default();
        *names.entry(name.to_string()).or_insert_with(|| {
            self.tools.add(Taught {
                server: server.to_string(),
                name: name.to_string(),
                slot,
                lessons: Vec::new(),
            })
        })
    }

    fn word(&mut self, text: &str) -> u32 {
        if let Some(&id) = self.vocabulary.get(text) {
            return id;
        }
        let id = self.words.add(Word {
            text: text.to_string(),
            lessons: Vec::new(),
            tools: 0,
        }) as u32;
        self.vocabulary.insert(text.to_string(), id);
        id
    }

    /// Whether the tool answered a request that has the word.
    fn tells(&self, tool: usize, word: u32) -> bool {
        let mut own = self.tools.things[tool].lessons.iter();
        own.any(|at| self.lessons.things[*at].words.binary_search(&word).is_ok())
    }

    fn forget(&mut self, lesson: usize) {
        let Lesson { tool, words, .. } = std::mem::take(&mut self.lessons.things[lesson]);
        self.lessons.free.push(lesson);
        self.tools.things[tool]
            .lessons
            .retain(|known| *known != lesson);
        for id in words {
            let counts = self.tools.things[tool].slot.is_some() && !self.tells(tool, id);
            let word = &mut self.words.things[id as usize];
            word.tools -= usize::from(counts);
            word.lessons.retain(|known| *known != lesson);
            if word.lessons.is_empty() {
                self.vocabulary.remove(&std::mem::take(&mut word.text));
                self.words.free.push(id as usize);
            }
        }
        let gone = &mut self.tools.things[tool];
        if gone.lessons.is_empty() {
            gone.slot = None;
            if let Some(names) = self.places.get_mut(&gone.server) {
                names.remove(&gone.name);
                if names.is_empty() {
                    self.places.remove(&gone.server);
                }
            }
            self.tools.free.push(tool);
        }
    }

    /// Compares a request with the earlier ones. A tool counts more for each of its requests
    /// that is alike, and most for the same request. `tools` is how many the index holds.
    fn recall(&self, request: &[String], tools: usize) -> Recalled {
        let mut weights = vec![0; tools + 1];
        let mut weigh = |spread: usize| {
            if weights[spread] == 0 {
                weights[spread] = weight(tools, spread);
            }
            weights[spread]
        };
        let mut shared = vec![0; self.lessons.things.len()];
        let mut size = 0;
        let mut words = Vec::with_capacity(request.len());
        for word in request {
            let known = self.vocabulary.get(word);
            let known = known.map(|id| &self.words.things[*id as usize]);
            let weight = weigh(known.map_or(0, |word| word.tools));
            let lessons = known.map_or(&[][..], |word| &word.lessons);
            for lesson in lessons {
                shared[*lesson] += weight;
            }
            size += weight;
            words.push((weight, lessons));
        }

        let mut sums = vec![0; self.tools.things.len()];
        for (lesson, shared) in self.lessons.things.iter().zip(&mut shared) {
            if *shared * LEAST_SHARE <= size {
                *shared = 0;
                continue;
            }
            let ids = lesson.words.iter();
            let spreads = ids.map(|id| self.words.things[*id as usize].tools);
            let whole: u64 = spreads.map(&mut weigh).sum();
            let likeness = (*shared * *shared) as f64 / (size * whole) as f64;
            let same = *shared == size && *shared == whole;
            let times = if same { u64::from(lesson.times) } else { 1 };
            sums[lesson.tool] += times * (likeness * LIKENESS_UNIT).round() as u64;
        }

        let strength = |sum: u64| {
            let sum = (sum as f64 / LIKENESS_UNIT) as f32;
            sum / (sum + HALF)
        };
        let alike = |(weight, lessons): (u64, &[usize])| {
            let alike = lessons.iter().filter(|lesson| shared[**lesson] > 0);
            let tools = alike.map(|lesson| self.lessons.things[*lesson].tool);
            let mut tools: Vec<usize> = tools.collect();
            tools.sort_unstable();
            tools.dedup();
            (weight, tools)
        };
        Recalled {
            strengths: sums.into_iter().map(strength).collect(),
            words: words.into_iter().map(alike).collect(),
        }
    }
}

/// What the earlier requests say about a new one.
struct Recalled {
    /// How well each tool answered requests like this one, from 0 to 1.
    strengths: Vec<f32>,
    /// The weight of each word of the request, and the tools whose requests had it.
    words: Vec<(u64, Vec<usize>)>,
}

impl Index {
    /// Learns that this tool answered a request, for the requests to come.
    ///
    /// Later searches with some of the same words find the tool, also when its
    /// definition says none of them. Call this when a tool that the model chose did
    /// its work, and keep the pairs yourself if they are to outlast the program: what
    /// is learned lives in memory only. The more of the words a new request has, and
    /// the rarer they are, the more it counts.
    ///
    /// A tool gets the score of its definition or the score of its earlier requests,
    /// whichever is higher, and a tenth of the other. So tools that nobody has used yet
    /// lose little. The last 50 different requests of a tool are kept, also while it is
    /// not in the index.
    ///
    /// Everyone who searches this index gets the results of what it learned. Keep one
    /// index for each user, or team, whose requests may not shape the results of others.
    ///
    /// Returns whether the request has a word to learn from.
    ///
    /// ```
    /// use toolcue::{Index, Tool};
    ///
    /// let mut index = Index::new();
    /// index.add(Tool::new("create_event").server("calendar").description("Add an event."));
    /// assert!(index.search("book a table for two", 5).is_empty());
    ///
    /// index.learn("book a table for Friday", "calendar", "create_event");
    ///
    /// let hits = index.search("book a table for two", 5);
    /// assert_eq!(hits[0].name, "create_event");
    /// ```
    pub fn learn(&mut self, request: &str, server: &str, name: &str) -> bool {
        let words = content(request);
        if words.is_empty() {
            return false;
        }
        let slot = self.slots.get(server).and_then(|names| names.get(name));
        self.lessons.add(server, name, slot.copied(), &words);
        true
    }

    /// What earlier requests add to these scores: for each word of the request that they had
    /// too, the tools and how much more they get.
    pub(super) fn learned(
        &self,
        ranker: &Ranker,
        request: &str,
        scores: &[f32],
    ) -> Vec<(String, Vec<(u32, f32)>)> {
        if self.lessons.lessons.things.is_empty() {
            return Vec::new();
        }
        let request = content(request);
        let Recalled { strengths, words } = self.lessons.recall(&request, self.count);
        let rarity = |word: &String| ranker.rarity(self.postings(word));
        let most = (SATURATION + 1.0) * request.iter().map(rarity).sum::<f32>();

        let mut wholes = vec![0; strengths.len()];
        for (weight, tools) in &words {
            for tool in tools {
                wholes[*tool] += weight;
            }
        }
        // Each word gets its part, so that a word which better tools cover counts less.
        let part = |weight: u64, tool: usize| {
            let slot = self.lessons.tools.things[tool].slot?;
            let (learned, own) = (most * strengths[tool], scores[slot as usize]);
            let more = if learned > own {
                learned - own + LOWER_SCORE * own
            } else {
                LOWER_SCORE * learned
            };
            (more > 0.0).then(|| (slot, more * weight as f32 / wholes[tool] as f32))
        };
        let parts = words.into_iter().map(|(weight, tools)| {
            let parts = tools.into_iter().filter_map(|tool| part(weight, tool));
            parts.collect::<Vec<_>>()
        });
        let found = request.into_iter().zip(parts);
        found.filter(|(_, parts)| !parts.is_empty()).collect()
    }
}

/// The square of how much a word counts that the requests of `spread` tools have.
fn weight(tools: usize, spread: usize) -> u64 {
    let rarity = (1.0 + (tools as f32 + 0.5) / (spread as f32 + 0.5)).ln();
    (rarity * rarity * WEIGHT_UNIT).round() as u64
}

/// The words of a request that say what it is about. Numbers belong to one request alone.
fn content(request: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for word in text::split(request) {
        let is_number = word.text.bytes().all(|b| b.is_ascii_digit());
        if word.compound || is_number || text::is_stop_word(&word.text) {
            continue;
        }
        let stem = text::stem(&word.text);
        if !found.iter().any(|known| *known == stem) {
            found.push(stem.into_owned());
            if found.len() == MOST_WORDS {
                break;
            }
        }
    }
    found
}
