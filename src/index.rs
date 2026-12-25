use crate::supply::Role;
use crate::text;
use crate::tool::Tool;
use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt;
use std::ops::Bound;
use std::sync::Arc;

mod lessons;
mod several;
mod suppliers;

use lessons::Lessons;
pub use several::HOW_TO_SEARCH;
pub use suppliers::Supplier;
use suppliers::Supply;

const FIELDS: usize = 6;
const SATURATION: f32 = 1.6;
const PAIR_WEIGHT: f32 = 0.4;
const PREFIX_WEIGHT: f32 = 0.6;
/// The longest beginning of an unknown word that is looked up. Tool names are not longer, and
/// without an end a DNA sequence in the request would block the search.
const LONGEST_PREFIX: usize = 128;
const OVERLAP_PENALTY: f32 = 0.3;
const EXTRA_CANDIDATES: usize = 40;
const COVERED_RESULTS: usize = 50;

/// A part of a tool that a word was found in.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum Field {
    /// The name or the title.
    Name,
    /// The server.
    Server,
    /// The description.
    Description,
    /// The name of a parameter.
    ParamName,
    /// The description of a parameter.
    ParamDescription,
    /// A value that a parameter accepts.
    ParamValue,
    /// An earlier request that the tool answered, see [`Index::learn`].
    Request,
}

impl Field {
    const ALL: [Field; FIELDS] = [
        Field::Name,
        Field::Server,
        Field::Description,
        Field::ParamName,
        Field::ParamDescription,
        Field::ParamValue,
    ];

    fn length_effect(self) -> f32 {
        match self {
            Field::Description | Field::ParamDescription => 0.75,
            _ => 0.5,
        }
    }
}

/// How much a match counts in each part of a tool.
///
/// The defaults were chosen on public tool search data.
///
/// ```
/// use toolcue::{Index, Weights};
///
/// let mut weights = Weights::default();
/// weights.server = 0.0;
/// let index = Index::with_weights(weights);
/// assert!(index.is_empty());
/// ```
#[derive(Clone, Copy, Debug, PartialEq)]
#[non_exhaustive]
pub struct Weights {
    /// The name and the title.
    pub name: f32,
    /// The server.
    pub server: f32,
    /// The description.
    pub description: f32,
    /// The names of the parameters.
    pub param_names: f32,
    /// The descriptions of the parameters.
    pub param_descriptions: f32,
    /// The values that the parameters accept.
    pub param_values: f32,
}

impl Default for Weights {
    fn default() -> Self {
        Weights {
            name: 1.5,
            server: 1.0,
            description: 1.0,
            param_names: 0.5,
            param_descriptions: 0.5,
            param_values: 1.0,
        }
    }
}

impl Weights {
    fn by_field(&self) -> [f32; FIELDS] {
        [
            self.name,
            self.server,
            self.description,
            self.param_names,
            self.param_descriptions,
            self.param_values,
        ]
        .map(|w| w.max(0.0))
    }
}

/// A tool that fits a request.
#[derive(Clone, Copy, Debug, PartialEq)]
#[non_exhaustive]
pub struct Hit<'a> {
    /// The name of the tool.
    pub name: &'a str,
    /// The server of the tool, or an empty string.
    pub server: &'a str,
    /// How well the tool fits, less what earlier results already cover.
    ///
    /// Scores compare tools within one search, not between searches.
    pub score: f32,
    /// Whether the request contains the exact name of the tool.
    ///
    /// These tools come first, whatever their score.
    pub exact: bool,
}

impl<'a> Hit<'a> {
    /// A tool that no search found, with a score of zero.
    ///
    /// Lets [`Index::suppliers`] start from tools that an agent already has.
    #[must_use]
    pub fn named(server: &'a str, name: &'a str) -> Self {
        Hit {
            name,
            server,
            score: 0.0,
            exact: false,
        }
    }
}

/// One word that made a tool fit a request.
#[derive(Clone, Debug, PartialEq)]
#[non_exhaustive]
pub struct Reason {
    /// The indexed word, or two neighboring words, in the form used for matching.
    pub word: String,
    /// The part of the tool it was found in.
    pub field: Field,
    /// Its share of the score.
    pub score: f32,
}

type Counts = [u16; FIELDS];

#[derive(Clone)]
struct Posting {
    slot: u32,
    counts: Counts,
}

#[derive(Clone)]
struct Term {
    text: Arc<str>,
    postings: Vec<Posting>,
}

#[derive(Clone)]
struct Entry {
    name: String,
    server: String,
    lengths: [u32; FIELDS],
    terms: Vec<u32>,
    pairs: Vec<(u32, u32)>,
    role: Box<Role>,
}

impl Entry {
    fn keys(&self) -> Vec<String> {
        let name = text::compact(&self.name);
        let full = text::compact(&self.server) + &name;
        let mut keys = vec![name, full];
        keys.dedup();
        keys.retain(|k| !k.is_empty());
        keys
    }

    fn hit(&self, score: f32, exact: bool) -> Hit<'_> {
        Hit {
            name: &self.name,
            server: &self.server,
            score,
            exact,
        }
    }
}

#[derive(Clone, Copy)]
enum Mark {
    Word(u32),
    Pair(u32, u32),
}

struct Clue<'a> {
    mark: Mark,
    postings: &'a [Posting],
    weight: f32,
}

struct Ranker {
    weights: [f32; FIELDS],
    averages: [f32; FIELDS],
    count: f32,
}

impl Ranker {
    fn rarity(&self, postings: &[Posting]) -> f32 {
        let found = postings.len() as f32;
        (1.0 + (self.count - found + 0.5) / (found + 0.5)).ln()
    }

    fn parts(&self, counts: &Counts, lengths: &[u32; FIELDS]) -> [f32; FIELDS] {
        let mut parts = [0.0; FIELDS];
        for (i, field) in Field::ALL.iter().enumerate() {
            if counts[i] > 0 {
                let effect = field.length_effect();
                let length = lengths[i] as f32 / self.averages[i];
                parts[i] =
                    self.weights[i] * f32::from(counts[i]) / (1.0 - effect + effect * length);
            }
        }
        parts
    }

    fn gain(&self, clue: &Clue<'_>, parts: &[f32; FIELDS]) -> f32 {
        let sum: f32 = parts.iter().sum();
        let share = sum * (SATURATION + 1.0) / (SATURATION + sum);
        clue.weight * self.rarity(clue.postings) * share
    }
}

/// An in-memory index of tools.
///
/// Tools can be added, replaced and removed at any time. The result of a search
/// depends only on the tools in the index and on what it learned about them, not on
/// the order they arrived in.
#[derive(Clone, Default)]
pub struct Index {
    weights: Weights,
    entries: Vec<Option<Entry>>,
    free_slots: Vec<u32>,
    slots: BTreeMap<String, BTreeMap<String, u32>>,
    names: HashMap<String, Vec<u32>>,
    vocabulary: HashMap<Arc<str>, u32>,
    sorted: BTreeMap<Arc<str>, u32>,
    terms: Vec<Term>,
    free_terms: Vec<u32>,
    pairs: HashMap<(u32, u32), Vec<Posting>>,
    totals: [u64; FIELDS],
    count: usize,
    supply: Supply,
    lessons: Lessons,
}

impl Index {
    /// An empty index.
    #[must_use]
    pub fn new() -> Self {
        Index::default()
    }

    /// An empty index with its own field weights.
    #[must_use]
    pub fn with_weights(weights: Weights) -> Self {
        Index {
            weights,
            ..Index::default()
        }
    }

    /// Adds a tool, replacing the tool with the same server and name.
    ///
    /// Returns whether the tool is new.
    pub fn add(&mut self, tool: Tool) -> bool {
        let new = !self.remove(&tool.server, &tool.name);
        let slot = self.free_slots.pop().unwrap_or_else(|| {
            self.entries.push(None);
            self.entries.len() as u32 - 1
        });
        let entry = self.read(slot, tool);
        for key in entry.keys() {
            self.names.entry(key).or_default().push(slot);
        }
        for (total, length) in self.totals.iter_mut().zip(entry.lengths) {
            *total += u64::from(length);
        }
        self.slots
            .entry(entry.server.clone())
            .or_default()
            .insert(entry.name.clone(), slot);
        self.lessons.moved(&entry.server, &entry.name, Some(slot));
        self.entries[slot as usize] = Some(entry);
        self.count += 1;
        new
    }

    /// Removes a tool. Returns whether it was there.
    pub fn remove(&mut self, server: &str, name: &str) -> bool {
        let Some(names) = self.slots.get_mut(server) else {
            return false;
        };
        let Some(slot) = names.remove(name) else {
            return false;
        };
        if names.is_empty() {
            self.slots.remove(server);
        }
        if let Some(entry) = self.entries[slot as usize].take() {
            self.forget(slot, &entry);
        }
        self.lessons.moved(server, name, None);
        self.free_slots.push(slot);
        self.count -= 1;
        true
    }

    /// Removes every tool of a server. Returns how many there were.
    ///
    /// Together with [`add`](Index::add), this keeps the index current when an
    /// MCP server reports that its tool list changed.
    pub fn remove_server(&mut self, server: &str) -> usize {
        let names: Vec<String> = match self.slots.get(server) {
            Some(names) => names.keys().cloned().collect(),
            None => return 0,
        };
        names.iter().filter(|n| self.remove(server, n)).count()
    }

    /// Whether the index holds this tool.
    #[must_use]
    pub fn contains(&self, server: &str, name: &str) -> bool {
        self.slots
            .get(server)
            .is_some_and(|names| names.contains_key(name))
    }

    /// The number of tools.
    #[must_use]
    pub fn len(&self) -> usize {
        self.count
    }

    /// Whether the index holds no tool.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.count == 0
    }

    /// The best tools for a request, best first, at most `limit` of them.
    ///
    /// The request can be a few keywords, a full question, or one or more tool
    /// names. Tools that share no word with it are left out, so the result can be
    /// empty.
    #[must_use]
    pub fn search(&self, request: &str, limit: usize) -> Vec<Hit<'_>> {
        self.search_where(request, limit, |_| true)
    }

    /// Like [`search`](Index::search), among the tools that `allowed` accepts.
    ///
    /// The filter runs before the ranking is cut to `limit`, so tools that a user
    /// may not call never take the place of tools that they may.
    ///
    /// ```
    /// use toolcue::{Index, Tool};
    ///
    /// let mut index = Index::new();
    /// index.add(Tool::new("delete_file").description("Delete a file."));
    /// index.add(Tool::new("read_file").description("Read a file."));
    ///
    /// let hits = index.search_where("file", 5, |hit| !hit.name.starts_with("delete"));
    /// assert_eq!(hits.len(), 1);
    /// ```
    #[must_use]
    pub fn search_where<F>(&self, request: &str, limit: usize, allowed: F) -> Vec<Hit<'_>>
    where
        F: Fn(&Hit<'_>) -> bool,
    {
        if limit == 0 || self.is_empty() {
            return Vec::new();
        }
        let ranker = self.ranker();
        let mut gains: Vec<Vec<(u32, f32)>> = self
            .clues(request)
            .iter()
            .map(|clues| self.gains(&ranker, clues))
            .collect();
        let mut scores = vec![0.0_f32; self.entries.len()];
        let mut found: Vec<u32> = Vec::new();
        let mut count = |scores: &mut [f32], gains: &[Vec<(u32, f32)>]| {
            for &(slot, gain) in gains.iter().flatten() {
                let score = &mut scores[slot as usize];
                if *score == 0.0 {
                    found.push(slot);
                }
                *score += gain;
            }
        };
        count(&mut scores, &gains);
        let learned = self.learned(&ranker, request, &scores);
        let learned: Vec<_> = learned.into_iter().map(|(_, tools)| tools).collect();
        count(&mut scores, &learned);
        gains.extend(learned);
        let exact = self.named_in(request);
        found.extend(exact.iter().filter(|s| scores[**s as usize] == 0.0));

        let mut hits: Vec<(u32, Hit<'_>)> = found
            .into_iter()
            .filter_map(|slot| {
                let entry = self.entries[slot as usize].as_ref()?;
                Some((
                    slot,
                    entry.hit(scores[slot as usize], exact.contains(&slot)),
                ))
            })
            .filter(|(_, hit)| allowed(hit))
            .collect();
        let keep = limit.saturating_add(EXTRA_CANDIDATES);
        if hits.len() > keep {
            hits.select_nth_unstable_by(keep, |a, b| best_first(&a.1, &b.1));
            hits.truncate(keep);
        }
        hits.sort_unstable_by(|a, b| best_first(&a.1, &b.1));
        cover(hits, &gains, limit)
    }

    /// Why a tool fits a request, strongest reason first.
    ///
    /// Empty when the tool is not in the index or shares no word with the request.
    ///
    /// ```
    /// use toolcue::{Field, Index, Tool};
    ///
    /// let mut index = Index::new();
    /// index.add(Tool::new("send_email").description("Send a message."));
    ///
    /// let reasons = index.explain("email the report", "", "send_email");
    /// assert_eq!(reasons[0].word, "email");
    /// assert_eq!(reasons[0].field, Field::Name);
    /// ```
    #[must_use]
    pub fn explain(&self, request: &str, server: &str, name: &str) -> Vec<Reason> {
        let Some(&slot) = self.slots.get(server).and_then(|names| names.get(name)) else {
            return Vec::new();
        };
        let Some(entry) = &self.entries[slot as usize] else {
            return Vec::new();
        };
        let ranker = self.ranker();
        let mut reasons = Vec::new();
        let mut scores = vec![0.0; self.entries.len()];
        for clues in self.clues(request) {
            let best = clues
                .iter()
                .filter_map(|clue| {
                    let posting = clue.postings.iter().find(|p| p.slot == slot)?;
                    let parts = ranker.parts(&posting.counts, &entry.lengths);
                    Some((ranker.gain(clue, &parts), parts, clue))
                })
                .max_by(|a, b| a.0.total_cmp(&b.0));
            if let Some((gain, parts, clue)) = best {
                scores[slot as usize] += gain;
                let sum: f32 = parts.iter().sum();
                for (field, part) in Field::ALL.into_iter().zip(parts) {
                    if part > 0.0 {
                        reasons.push(Reason {
                            word: self.word(clue.mark),
                            field,
                            score: gain * part / sum,
                        });
                    }
                }
            }
        }
        for (word, tools) in self.learned(&ranker, request, &scores) {
            let gain = tools.iter().find(|(tool, _)| *tool == slot);
            reasons.extend(gain.map(|(_, score)| Reason {
                word,
                field: Field::Request,
                score: *score,
            }));
        }
        reasons.sort_by(|a, b| {
            b.score
                .total_cmp(&a.score)
                .then_with(|| a.word.cmp(&b.word))
        });
        reasons
    }

    fn read(&mut self, slot: u32, tool: Tool) -> Entry {
        let mut reader = Reader::default();
        reader.name(self, Field::Name, &tool.name);
        reader.prose(self, Field::Name, &tool.title);
        reader.name(self, Field::Server, &tool.server);
        reader.prose(self, Field::Description, &tool.description);
        for param in &tool.params {
            reader.name(self, Field::ParamName, &param.name);
            reader.prose(self, Field::ParamDescription, &param.description);
            for value in &param.values {
                reader.prose(self, Field::ParamValue, value);
            }
        }
        for (&term, &counts) in &reader.terms {
            self.terms[term as usize]
                .postings
                .push(Posting { slot, counts });
        }
        for (&pair, &counts) in &reader.pairs {
            self.pairs
                .entry(pair)
                .or_insert_with(|| Vec::with_capacity(1))
                .push(Posting { slot, counts });
        }
        let role = Box::new(Role::read(&tool));
        self.supply.add(slot, &tool.server, &role);
        Entry {
            role,
            name: tool.name,
            server: tool.server,
            lengths: reader.lengths,
            terms: reader.terms.into_keys().collect(),
            pairs: reader.pairs.into_keys().collect(),
        }
    }

    fn forget(&mut self, slot: u32, entry: &Entry) {
        self.supply.remove(slot, &entry.server, &entry.role);
        for key in entry.keys() {
            if let Some(slots) = self.names.get_mut(&key) {
                slots.retain(|s| *s != slot);
                if slots.is_empty() {
                    self.names.remove(&key);
                }
            }
        }
        for pair in &entry.pairs {
            if let Some(postings) = self.pairs.get_mut(pair) {
                postings.retain(|p| p.slot != slot);
                if postings.is_empty() {
                    self.pairs.remove(pair);
                }
            }
        }
        for &id in &entry.terms {
            let term = &mut self.terms[id as usize];
            term.postings.retain(|p| p.slot != slot);
            if term.postings.is_empty() {
                self.vocabulary.remove(&term.text);
                self.sorted.remove(&term.text);
                self.free_terms.push(id);
            }
        }
        for (total, length) in self.totals.iter_mut().zip(entry.lengths) {
            *total -= u64::from(length);
        }
    }

    fn term(&mut self, text: &str) -> u32 {
        if let Some(&id) = self.vocabulary.get(text) {
            return id;
        }
        let text: Arc<str> = text.into();
        let term = Term {
            text: Arc::clone(&text),
            postings: Vec::new(),
        };
        let id = match self.free_terms.pop() {
            Some(id) => {
                self.terms[id as usize] = term;
                id
            }
            None => {
                self.terms.push(term);
                self.terms.len() as u32 - 1
            }
        };
        self.vocabulary.insert(Arc::clone(&text), id);
        self.sorted.insert(text, id);
        id
    }

    fn ranker(&self) -> Ranker {
        let count = self.count as f32;
        Ranker {
            weights: self.weights.by_field(),
            averages: self.totals.map(|t| (t as f32 / count).max(1.0)),
            count,
        }
    }

    fn clues(&self, request: &str) -> Vec<Vec<Clue<'_>>> {
        let words = text::split(request);
        let only_stop_words = words
            .iter()
            .all(|w| w.compound || text::is_stop_word(&w.text));
        let mut seen = HashSet::new();
        let mut seen_pairs = HashSet::new();
        let mut unknown = HashSet::new();
        let mut previous = None;
        let mut clues = Vec::new();
        for word in &words {
            if word.compound {
                if let Some(&id) = self.vocabulary.get(word.text.as_str()) {
                    if seen.insert(id) {
                        clues.push(vec![self.clue(id, 1.0)]);
                    }
                }
                continue;
            }
            if !only_stop_words && text::is_stop_word(&word.text) {
                continue;
            }
            let stem = text::stem(&word.text);
            let known = self.vocabulary.get(stem.as_ref()).copied();
            if let Some((a, b)) = previous.zip(known) {
                if let Some(postings) = self.pairs.get(&(a, b)) {
                    if seen_pairs.insert((a, b)) {
                        clues.push(vec![Clue {
                            mark: Mark::Pair(a, b),
                            postings,
                            weight: PAIR_WEIGHT,
                        }]);
                    }
                }
            }
            previous = known;
            match known {
                Some(id) => {
                    if seen.insert(id) {
                        clues.push(vec![self.clue(id, 1.0)]);
                    }
                }
                None => {
                    let related = self.related(&stem);
                    if !related.is_empty() && unknown.insert(stem) {
                        clues.push(related);
                    }
                }
            }
        }
        clues
    }

    /// The tools that hold a word in the form used for matching.
    fn postings(&self, word: &str) -> &[Posting] {
        let id = self.vocabulary.get(word);
        id.map_or(&[], |id| &self.terms[*id as usize].postings)
    }

    fn clue(&self, id: u32, weight: f32) -> Clue<'_> {
        Clue {
            mark: Mark::Word(id),
            postings: &self.terms[id as usize].postings,
            weight,
        }
    }

    fn word(&self, mark: Mark) -> String {
        let text = |id: u32| self.terms[id as usize].text.as_ref();
        match mark {
            Mark::Word(id) => text(id).to_string(),
            Mark::Pair(a, b) => format!("{} {}", text(a), text(b)),
        }
    }

    fn related(&self, word: &str) -> Vec<Clue<'_>> {
        let letters = word.chars().count();
        if letters < 3 || word.starts_with(|c: char| c.is_ascii_digit()) {
            return Vec::new();
        }
        let clue = |text: &str, id: u32| {
            let length = text.chars().count();
            let closeness = letters.min(length) as f32 / letters.max(length) as f32;
            self.clue(id, PREFIX_WEIGHT * closeness)
        };
        let longer = self
            .sorted
            .range::<str, _>((Bound::Included(word), Bound::Unbounded))
            .take_while(|(text, _)| text.starts_with(word))
            .map(|(text, &id)| clue(text, id));
        let shorter = word
            .char_indices()
            .take(LONGEST_PREFIX)
            .skip(4)
            .filter_map(|(end, _)| self.vocabulary.get_key_value(&word[..end]))
            .map(|(text, &id)| clue(text, id));
        let root = text::root(word)
            .and_then(|root| self.vocabulary.get(root.as_str()))
            .map(|&id| self.clue(id, PREFIX_WEIGHT));
        longer.chain(shorter).chain(root).collect()
    }

    fn gains(&self, ranker: &Ranker, clues: &[Clue<'_>]) -> Vec<(u32, f32)> {
        let mut gains: Vec<(u32, f32)> = clues
            .iter()
            .flat_map(|clue| clue.postings.iter().map(move |p| (clue, p)))
            .filter_map(|(clue, posting)| {
                let entry = self.entries[posting.slot as usize].as_ref()?;
                let parts = ranker.parts(&posting.counts, &entry.lengths);
                Some((posting.slot, ranker.gain(clue, &parts)))
            })
            .filter(|(_, gain)| *gain > 0.0)
            .collect();
        if clues.len() > 1 {
            gains.sort_unstable_by(|a, b| a.0.cmp(&b.0).then(b.1.total_cmp(&a.1)));
            gains.dedup_by_key(|(slot, _)| *slot);
        }
        gains
    }

    fn named_in(&self, request: &str) -> Vec<u32> {
        let mut found = Vec::new();
        let mut look = |text: &str| {
            let key = text::compact(text);
            let bare = key.strip_prefix("mcp").unwrap_or_default();
            for slots in [key.as_str(), bare]
                .iter()
                .filter_map(|k| self.names.get(*k))
            {
                found.extend(slots);
            }
        };
        look(request);
        request
            .split(|c: char| c.is_whitespace() || ",;\"'`()[]{}<>?!".contains(c))
            .filter(|token| text::split(token).len() > 1)
            .for_each(&mut look);
        found.sort_unstable();
        found.dedup();
        found
    }
}

fn best_first(a: &Hit<'_>, b: &Hit<'_>) -> Ordering {
    b.exact
        .cmp(&a.exact)
        .then_with(|| b.score.total_cmp(&a.score))
        .then_with(|| a.name.cmp(b.name))
        .then_with(|| a.server.cmp(b.server))
}

fn cover<'a>(hits: Vec<(u32, Hit<'a>)>, gains: &[Vec<(u32, f32)>], limit: usize) -> Vec<Hit<'a>> {
    let places: HashMap<u32, usize> = hits.iter().enumerate().map(|(i, h)| (h.0, i)).collect();
    let mut parts = vec![vec![0.0_f32; gains.len()]; hits.len()];
    for (g, list) in gains.iter().enumerate() {
        for (slot, gain) in list {
            if let Some(&i) = places.get(slot) {
                parts[i][g] = *gain;
            }
        }
    }
    let mut covered = vec![0.0_f32; gains.len()];
    let mut left: Vec<usize> = (0..hits.len()).collect();
    let mut chosen = Vec::with_capacity(limit.min(hits.len()));
    let pick = |i: usize, score: f32| Hit { score, ..hits[i].1 };
    while chosen.len() < limit.min(COVERED_RESULTS) && !left.is_empty() {
        let mut best = (0, fresh(&parts[left[0]], &covered));
        if !hits[left[0]].1.exact {
            for (at, &i) in left.iter().enumerate().skip(1) {
                let score = fresh(&parts[i], &covered);
                if score > best.1 {
                    best = (at, score);
                }
            }
        }
        let i = left.remove(best.0);
        for (done, part) in covered.iter_mut().zip(&parts[i]) {
            *done = done.max(*part);
        }
        chosen.push(pick(i, best.1));
    }
    let mut rest: Vec<Hit<'a>> = left
        .into_iter()
        .map(|i| pick(i, fresh(&parts[i], &covered)))
        .collect();
    rest.sort_unstable_by(best_first);
    rest.truncate(limit - chosen.len());
    chosen.extend(rest);
    chosen
}

fn fresh(parts: &[f32], covered: &[f32]) -> f32 {
    parts
        .iter()
        .zip(covered)
        .map(|(part, done)| part - OVERLAP_PENALTY * part.min(*done))
        .sum()
}

#[derive(Default)]
struct Reader {
    terms: BTreeMap<u32, Counts>,
    pairs: BTreeMap<(u32, u32), Counts>,
    lengths: [u32; FIELDS],
}

impl Reader {
    fn name(&mut self, index: &mut Index, field: Field, text: &str) {
        self.words(index, field, text::split(text));
    }

    fn prose(&mut self, index: &mut Index, field: Field, text: &str) {
        let mut words = text::split(text);
        words.retain(|w| !w.compound && !text::is_stop_word(&w.text));
        self.words(index, field, words);
    }

    fn words(&mut self, index: &mut Index, field: Field, words: Vec<text::Word>) {
        let at = field as usize;
        let mut previous = None;
        for word in words {
            if word.compound {
                let term = index.term(&word.text);
                bump(self.terms.entry(term).or_default(), at);
                continue;
            }
            let stem = text::stem(&word.text);
            if let Some(root) = text::root(&stem) {
                bump(self.terms.entry(index.term(&root)).or_default(), at);
            }
            let term = index.term(&stem);
            bump(self.terms.entry(term).or_default(), at);
            self.lengths[at] += 1;
            if let Some(last) = previous.replace(term) {
                bump(self.pairs.entry((last, term)).or_default(), at);
            }
        }
    }
}

fn bump(counts: &mut Counts, at: usize) {
    counts[at] = counts[at].saturating_add(1);
}

impl Extend<Tool> for Index {
    fn extend<I: IntoIterator<Item = Tool>>(&mut self, tools: I) {
        for tool in tools {
            self.add(tool);
        }
    }
}

impl FromIterator<Tool> for Index {
    fn from_iter<I: IntoIterator<Item = Tool>>(tools: I) -> Self {
        let mut index = Index::new();
        index.extend(tools);
        index
    }
}

impl fmt::Debug for Index {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Index")
            .field("tools", &self.count)
            .field("words", &self.vocabulary.len())
            .field("weights", &self.weights)
            .finish()
    }
}
