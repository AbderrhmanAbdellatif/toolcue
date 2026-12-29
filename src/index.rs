use crate::supply::Role;
use crate::text::{self, Words};
use crate::tool::Tool;
use std::borrow::Cow;
use std::cmp::Ordering;
use std::collections::hash_map::Entry as Place;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt;
use std::ops::Bound;
use std::sync::{Arc, OnceLock};

mod lessons;
mod postings;
mod several;
mod suppliers;

use lessons::Lessons;
use postings::{PairHash, Posting, Postings, Shared, Shares};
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
struct Term {
    text: Arc<str>,
    postings: Postings,
    shares: Shares,
}

#[derive(Clone)]
struct Entry {
    tool: Tool,
    lengths: [u32; FIELDS],
    terms: Box<[u32]>,
    pairs: Box<[(u32, u32)]>,
    role: OnceLock<Box<Role>>,
}

impl Entry {
    fn keys(&self) -> Vec<String> {
        let name = text::compact(&self.tool.name);
        let full = text::compact(&self.tool.server) + &name;
        let mut keys = vec![name, full];
        keys.dedup();
        keys.retain(|k| !k.is_empty());
        keys
    }

    fn hit(&self, score: f32, exact: bool) -> Hit<'_> {
        Hit {
            name: &self.tool.name,
            server: &self.tool.server,
            score,
            exact,
        }
    }

    /// What the tool gives and needs. Read when suppliers are asked for.
    fn role(&self) -> &Role {
        self.role.get_or_init(|| Box::new(Role::read(&self.tool)))
    }
}

/// The tools of a server.
#[derive(Clone, Default)]
struct Server {
    slots: BTreeMap<String, u32>,
    supply: OnceLock<Supply>,
}

#[derive(Clone, Copy)]
enum Mark {
    Word(u32),
    Pair(u32, u32),
}

struct Clue<'a> {
    mark: Mark,
    postings: &'a Postings,
    weight: f32,
}

/// What the tools gain from one word of a request: their share of it, times a factor.
struct Gains<'a> {
    shares: Cow<'a, [(u32, f32)]>,
    factor: f32,
}

impl Gains<'_> {
    fn of(gains: Vec<(u32, f32)>) -> Self {
        Gains {
            shares: Cow::Owned(gains),
            factor: 1.0,
        }
    }

    fn each(&self, mut take: impl FnMut(usize, f32)) {
        for (slot, share) in self.shares.iter() {
            take(*slot as usize, self.factor * share);
        }
    }
}

struct Ranker {
    weights: [f32; FIELDS],
    averages: [f32; FIELDS],
    count: f32,
}

impl Ranker {
    fn rarity(&self, tools: usize) -> f32 {
        let found = tools as f32;
        (1.0 + (self.count - found + 0.5) / (found + 0.5)).ln()
    }

    fn factor(&self, clue: &Clue<'_>) -> f32 {
        clue.weight * self.rarity(clue.postings.all().len())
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

    fn share(parts: &[f32; FIELDS]) -> f32 {
        let sum: f32 = parts.iter().sum();
        sum * (SATURATION + 1.0) / (SATURATION + sum)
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
    servers: BTreeMap<String, Server>,
    names: HashMap<String, Vec<u32>>,
    vocabulary: HashMap<Arc<str>, u32>,
    sorted: BTreeMap<Arc<str>, u32>,
    terms: Vec<Term>,
    free_terms: Vec<u32>,
    shared: Shared,
    pairs: HashMap<(u32, u32), Postings, PairHash>,
    totals: [u64; FIELDS],
    count: usize,
    lessons: Lessons,
    notes: Notes,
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
        self.forget_shares();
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
        let Tool { server, name, .. } = &entry.tool;
        if !self.servers.contains_key(server) {
            self.servers.insert(server.clone(), Server::default());
        }
        if let Some(server) = self.servers.get_mut(server) {
            server.slots.insert(name.clone(), slot);
            if let Some(supply) = server.supply.get_mut() {
                supply.add(slot, entry.role());
            }
        }
        self.lessons.moved(server, name, Some(slot));
        self.entries[slot as usize] = Some(entry);
        self.count += 1;
        new
    }

    /// Removes a tool. Returns whether it was there.
    pub fn remove(&mut self, server: &str, name: &str) -> bool {
        let Some(tools) = self.servers.get_mut(server) else {
            return false;
        };
        let Some(slot) = tools.slots.remove(name) else {
            return false;
        };
        if let Some(entry) = self.entries[slot as usize].take() {
            if let Some(supply) = tools.supply.get_mut() {
                supply.remove(slot, entry.role());
            }
            if tools.slots.is_empty() {
                self.servers.remove(server);
            }
            self.forget(&[(slot, entry)]);
        }
        true
    }

    /// Removes every tool of a server. Returns how many there were.
    ///
    /// Together with [`add`](Index::add), this keeps the index current when an
    /// MCP server reports that its tool list changed.
    pub fn remove_server(&mut self, server: &str) -> usize {
        let Some(tools) = self.servers.remove(server) else {
            return 0;
        };
        let slots = tools.slots.into_values();
        let gone = slots.filter_map(|slot| Some((slot, self.entries[slot as usize].take()?)));
        let gone: Vec<(u32, Entry)> = gone.collect();
        self.forget(&gone);
        gone.len()
    }

    /// Whether the index holds this tool.
    #[must_use]
    pub fn contains(&self, server: &str, name: &str) -> bool {
        self.slot(server, name).is_some()
    }

    fn slot(&self, server: &str, name: &str) -> Option<u32> {
        self.servers.get(server)?.slots.get(name).copied()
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
        self.hits(self.find(request, limit, &allowed))
    }

    /// Does the work of [`search_where`](Index::search_where).
    fn find<F>(&self, request: &str, limit: usize, allowed: &F) -> Vec<Candidate>
    where
        F: Fn(&Hit<'_>) -> bool,
    {
        if limit == 0 || self.is_empty() {
            return Vec::new();
        }
        let ranker = self.ranker();
        let mut clues = self.clues(request, &[]);
        let mut gains: Vec<Gains<'_>> = clues.iter().map(|c| self.gains(&ranker, c)).collect();
        let (mut scores, mut found) = self.count(&gains);
        let hidden = self.hidden(&clues, &scores, allowed);
        if !hidden.is_empty() {
            clues = self.clues(request, &hidden);
            gains = clues.iter().map(|c| self.gains(&ranker, c)).collect();
            (scores, found) = self.count(&gains);
        }
        let learned = self.learned(&ranker, request, &scores).into_iter();
        let learned: Vec<Gains<'_>> = learned.map(|(_, tools)| Gains::of(tools)).collect();
        add_up(&learned, &mut scores, &mut found);
        gains.extend(learned);
        let exact = self.named_in(request);
        found.extend(exact.iter().filter(|s| scores[**s as usize] == 0.0));

        let mut best = Best::new(self, limit.saturating_add(EXTRA_CANDIDATES));
        for slot in found {
            let score = scores[slot as usize];
            let exact = !exact.is_empty() && exact.binary_search(&slot).is_ok();
            if !exact && score < best.least {
                continue;
            }
            let entry = self.entry(slot);
            if entry.is_some_and(|entry| allowed(&entry.hit(score, exact))) {
                best.add(Candidate { slot, score, exact });
            }
        }
        self.cover(&best.sorted(), &gains, limit)
    }

    /// The scores of all tools, and those that have one.
    fn count(&self, gains: &[Gains<'_>]) -> (Vec<f32>, Vec<u32>) {
        let mut scores = vec![0.0; self.entries.len()];
        let most = gains.iter().map(|gains| gains.shares.len()).sum();
        let mut found = Vec::with_capacity(scores.len().min(most));
        add_up(gains, &mut scores, &mut found);
        (scores, found)
    }

    /// The words of a request that only tools have which are not allowed. For the others it is as
    /// if no tool had them.
    fn hidden<F>(&self, clues: &[Vec<Clue<'_>>], scores: &[f32], allowed: &F) -> Vec<u32>
    where
        F: Fn(&Hit<'_>) -> bool,
    {
        let is_open = |posting: &Posting| {
            let entry = self.entry(posting.slot);
            entry.is_some_and(|e| allowed(&e.hit(scores[posting.slot as usize], false)))
        };
        let word = |clues: &Vec<Clue<'_>>| match clues.as_slice() {
            [Clue {
                mark: Mark::Word(id),
                postings,
                ..
            }] => (!postings.all().iter().any(is_open)).then_some(*id),
            _ => None,
        };
        clues.iter().filter_map(word).collect()
    }

    fn hits(&self, found: Vec<Candidate>) -> Vec<Hit<'_>> {
        let hit = |c: Candidate| Some(self.entry(c.slot)?.hit(c.score, c.exact));
        found.into_iter().filter_map(hit).collect()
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
        let Some(slot) = self.slot(server, name) else {
            return Vec::new();
        };
        let Some(entry) = self.entry(slot) else {
            return Vec::new();
        };
        let ranker = self.ranker();
        let mut reasons = Vec::new();
        let mut scores = vec![0.0; self.entries.len()];
        for clues in self.clues(request, &[]) {
            let best = clues
                .iter()
                .filter_map(|clue| {
                    let posting = clue.postings.of(slot)?;
                    let parts = ranker.parts(&posting.counts, &entry.lengths);
                    let gain = ranker.factor(clue) * Ranker::share(&parts);
                    Some((gain, parts, clue))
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

    /// Reads the words of a tool into the index.
    fn read(&mut self, slot: u32, tool: Tool) -> Entry {
        let notes = std::mem::take(&mut self.notes);
        let mut reader = Reader {
            index: self,
            slot,
            lengths: [0; FIELDS],
            notes,
        };
        reader.read(&tool);
        let Reader { lengths, notes, .. } = reader;
        let entry = Entry {
            tool,
            lengths,
            terms: notes.terms.as_slice().into(),
            pairs: notes.pairs.as_slice().into(),
            role: OnceLock::new(),
        };
        self.notes = notes;
        entry
    }

    /// What the searches kept for the next ones is wrong as soon as a tool comes or goes.
    fn forget_shares(&mut self) {
        for id in self.shared.take() {
            self.terms[id as usize].shares = Shares::default();
        }
    }

    /// Takes the words of tools that are gone out of the index.
    fn forget(&mut self, gone: &[(u32, Entry)]) {
        match gone {
            [] => {}
            [(only, _)] => self.forget_all(gone, |slot| slot == *only),
            _ => {
                let slots = each_once(gone.iter().map(|(slot, _)| *slot));
                let around = slots[0]..=slots[slots.len() - 1];
                // The tools of a server mostly stand together, so most others are told apart at once.
                self.forget_all(gone, |slot| {
                    around.contains(&slot) && slots.binary_search(&slot).is_ok()
                });
            }
        }
    }

    /// The list of a word is gone through once, however many of these tools have it.
    fn forget_all(&mut self, gone: &[(u32, Entry)], is_gone: impl Fn(u32) -> bool) {
        self.forget_shares();
        let entries = || gone.iter().map(|(_, entry)| entry);
        for key in each_once(entries().flat_map(Entry::keys)) {
            if let Some(slots) = self.names.get_mut(&key) {
                slots.retain(|slot| !is_gone(*slot));
                if slots.is_empty() {
                    self.names.remove(&key);
                }
            }
        }
        for pair in each_once(entries().flat_map(|entry| entry.pairs.iter().copied())) {
            if let Place::Occupied(mut postings) = self.pairs.entry(pair) {
                if postings.get_mut().remove(&is_gone) {
                    postings.remove();
                }
            }
        }
        for id in each_once(entries().flat_map(|entry| entry.terms.iter().copied())) {
            let term = &mut self.terms[id as usize];
            if term.postings.remove(&is_gone) {
                self.vocabulary.remove(&term.text);
                self.sorted.remove(&term.text);
                self.free_terms.push(id);
            }
        }
        for (slot, entry) in gone {
            for (total, length) in self.totals.iter_mut().zip(entry.lengths) {
                *total -= u64::from(length);
            }
            self.lessons
                .moved(&entry.tool.server, &entry.tool.name, None);
            self.free_slots.push(*slot);
        }
        self.count -= gone.len();
    }

    /// Puts a new word into the vocabulary and returns its number.
    fn name_term(&mut self, text: &str, postings: Postings) -> u32 {
        let text: Arc<str> = text.into();
        let term = Term {
            text: Arc::clone(&text),
            postings,
            shares: Shares::default(),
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

    /// The words of the request that tools have, without the `hidden` ones, and the pairs of them.
    fn clues(&self, request: &str, hidden: &[u32]) -> Vec<Vec<Clue<'_>>> {
        let words = text::split(request);
        let only_stop_words = words.iter().all(|w| w.compound || w.is_stop_word());
        let mut seen = HashSet::new();
        let mut seen_pairs = HashSet::new();
        let mut unknown = HashSet::new();
        let mut previous = None;
        let mut clues = Vec::new();
        for word in words.iter() {
            if word.compound {
                if let Some(&id) = self.vocabulary.get(word.text) {
                    if seen.insert(id) {
                        clues.push(vec![self.clue(id, 1.0)]);
                    }
                }
                continue;
            }
            if !only_stop_words && word.is_stop_word() {
                continue;
            }
            let stem = text::stem(word.text);
            let known = self.vocabulary.get(stem.as_ref()).copied();
            let known = known.filter(|id| !hidden.contains(id));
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

    /// How many tools hold a word in the form used for matching.
    fn spread(&self, word: &str) -> usize {
        let id = self.vocabulary.get(word);
        id.map_or(0, |id| self.terms[*id as usize].postings.all().len())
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

    /// What each of these tools gets for having a word, without those that get nothing.
    fn shares<'a>(
        &'a self,
        ranker: &'a Ranker,
        postings: &'a [Posting],
    ) -> impl Iterator<Item = (u32, f32)> + 'a {
        postings.iter().filter_map(|posting| {
            let entry = self.entry(posting.slot)?;
            let share = Ranker::share(&ranker.parts(&posting.counts, &entry.lengths));
            (share > 0.0).then_some((posting.slot, share))
        })
    }

    fn gains(&self, ranker: &Ranker, clues: &[Clue<'_>]) -> Gains<'_> {
        if let [clue] = clues {
            let postings = clue.postings.all();
            let shares = match clue.mark {
                Mark::Word(id) => {
                    let term = &self.terms[id as usize];
                    let make = || self.shares(ranker, postings).collect();
                    Cow::Borrowed(self.shared.get(id, &term.shares, make))
                }
                Mark::Pair(..) => Cow::Owned(self.shares(ranker, postings).collect()),
            };
            let factor = ranker.factor(clue);
            return Gains { shares, factor };
        }
        let mut gains = Vec::new();
        for clue in clues {
            let factor = ranker.factor(clue);
            let shares = self.shares(ranker, clue.postings.all());
            gains.extend(shares.map(|(slot, share)| (slot, factor * share)));
        }
        gains.sort_unstable_by(|a, b| a.0.cmp(&b.0).then(b.1.total_cmp(&a.1)));
        gains.dedup_by_key(|(slot, _)| *slot);
        Gains::of(gains)
    }

    fn entry(&self, slot: u32) -> Option<&Entry> {
        self.entries[slot as usize].as_ref()
    }

    fn best_first(&self, a: &Candidate, b: &Candidate) -> Ordering {
        let name = |c: &Candidate| self.entry(c.slot).map(|e| (&e.tool.name, &e.tool.server));
        b.exact
            .cmp(&a.exact)
            .then(b.score.total_cmp(&a.score))
            .then_with(|| name(a).cmp(&name(b)))
    }

    /// Picks one tool after the other, and counts less what earlier ones already cover.
    fn cover(&self, found: &[Candidate], gains: &[Gains<'_>], limit: usize) -> Vec<Candidate> {
        let mut places = vec![u32::MAX; self.entries.len()];
        for (place, candidate) in (0..).zip(found) {
            places[candidate.slot as usize] = place;
        }
        let words = gains.len();
        let mut parts = vec![0.0_f32; found.len() * words];
        for (word, gains) in gains.iter().enumerate() {
            gains.each(|slot, gain| {
                if places[slot] != u32::MAX {
                    parts[places[slot] as usize * words + word] = gain;
                }
            });
        }
        let of = |place: usize| &parts[place * words..(place + 1) * words];

        let mut covered = vec![0.0_f32; words];
        // The score of a tool only falls while others are picked, so its last one says whether it
        // can still be the best.
        let mut left: Vec<(usize, f32)> = found.iter().map(|c| c.score).enumerate().collect();
        let mut chosen = Vec::with_capacity(limit.min(found.len()));
        let pick = |place: usize, score: f32| Candidate {
            score,
            ..found[place]
        };
        while chosen.len() < limit.min(COVERED_RESULTS) && !left.is_empty() {
            let first = left[0].0;
            let mut best = (0, fresh(of(first), &covered));
            if !found[first].exact {
                for (at, (place, most)) in left.iter_mut().enumerate().skip(1) {
                    if *most > best.1 {
                        *most = fresh(of(*place), &covered);
                        if *most > best.1 {
                            best = (at, *most);
                        }
                    }
                }
            }
            let (place, _) = left.remove(best.0);
            for (done, part) in covered.iter_mut().zip(of(place)) {
                *done = done.max(*part);
            }
            chosen.push(pick(place, best.1));
        }
        if chosen.len() < limit {
            let rest = left.into_iter();
            let mut rest: Vec<Candidate> = rest
                .map(|(place, _)| pick(place, fresh(of(place), &covered)))
                .collect();
            rest.sort_unstable_by(|a, b| self.best_first(a, b));
            rest.truncate(limit - chosen.len());
            chosen.extend(rest);
        }
        chosen
    }

    fn named_in(&self, request: &str) -> Vec<u32> {
        let mut words = Words::default();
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
            .split(|c: char| {
                let ends = matches!(c, ',' | ';' | '"' | '\'' | '`' | '<' | '>' | '?' | '!')
                    || matches!(c, '(' | ')' | '[' | ']' | '{' | '}');
                ends || c.is_whitespace()
            })
            .filter(|token| words.read(token).has_several())
            .for_each(&mut look);
        found.sort_unstable();
        found.dedup();
        found
    }
}

/// A tool that may be among the results.
#[derive(Clone, Copy)]
struct Candidate {
    slot: u32,
    score: f32,
    exact: bool,
}

/// The best candidates of a search, at most `most` of them.
struct Best<'a> {
    index: &'a Index,
    most: usize,
    found: Vec<Candidate>,
    /// With a lower score than this, a tool is none of the best, unless it is exact.
    least: f32,
}

impl<'a> Best<'a> {
    fn new(index: &'a Index, most: usize) -> Self {
        Best {
            index,
            most,
            found: Vec::new(),
            least: 0.0,
        }
    }

    fn add(&mut self, new: Candidate) {
        self.found.push(new);
        if self.found.len() >= self.most.saturating_mul(2) {
            self.cut();
        }
    }

    fn cut(&mut self) {
        if self.found.len() > self.most {
            let by_rank = |a: &Candidate, b: &Candidate| self.index.best_first(a, b);
            let (_, last, _) = self.found.select_nth_unstable_by(self.most - 1, by_rank);
            self.least = if last.exact {
                f32::INFINITY
            } else {
                last.score
            };
            self.found.truncate(self.most);
        }
    }

    fn sorted(mut self) -> Vec<Candidate> {
        self.cut();
        self.found
            .sort_unstable_by(|a, b| self.index.best_first(a, b));
        self.found
    }
}

/// The same things, sorted, and each only once.
fn each_once<T: Ord>(things: impl Iterator<Item = T>) -> Vec<T> {
    let mut things: Vec<T> = things.collect();
    things.sort_unstable();
    things.dedup();
    things
}

/// Adds what the tools gain to their scores, and notes those that had none before.
fn add_up(gains: &[Gains<'_>], scores: &mut [f32], found: &mut Vec<u32>) {
    for gains in gains {
        gains.each(|slot, gain| {
            if scores[slot] == 0.0 {
                found.push(slot as u32);
            }
            scores[slot] += gain;
        });
    }
}

fn fresh(parts: &[f32], covered: &[f32]) -> f32 {
    parts
        .iter()
        .zip(covered)
        .map(|(part, done)| part - OVERLAP_PENALTY * part.min(*done))
        .sum()
}

/// What is written down while a tool is read. The next one uses the same memory again.
#[derive(Clone, Default)]
struct Notes {
    terms: Vec<u32>,
    pairs: Vec<(u32, u32)>,
    words: Words,
}

struct Reader<'a> {
    index: &'a mut Index,
    slot: u32,
    lengths: [u32; FIELDS],
    notes: Notes,
}

impl Reader<'_> {
    fn read(&mut self, tool: &Tool) {
        self.notes.terms.clear();
        self.notes.pairs.clear();
        self.name(Field::Name, &tool.name);
        self.prose(Field::Name, &tool.title);
        self.name(Field::Server, &tool.server);
        self.prose(Field::Description, &tool.description);
        for param in &tool.params {
            self.name(Field::ParamName, &param.name);
            self.prose(Field::ParamDescription, &param.description);
            for value in &param.values {
                self.prose(Field::ParamValue, value);
            }
        }
    }

    fn name(&mut self, field: Field, text: &str) {
        self.text(field, text, |_| true);
    }

    fn prose(&mut self, field: Field, text: &str) {
        self.text(field, text, |w| !w.compound && !w.is_stop_word());
    }

    fn text(&mut self, field: Field, text: &str, counts: impl Fn(&text::Word<'_>) -> bool) {
        let at = field as usize;
        let mut words = std::mem::take(&mut self.notes.words);
        let mut previous = None;
        for word in words.read(text).iter().filter(counts) {
            if word.compound {
                self.count(word.text, at);
                continue;
            }
            let stem = text::stem(word.text);
            if let Some(root) = text::root(&stem) {
                self.count(&root, at);
            }
            let term = self.count(&stem, at);
            self.lengths[at] += 1;
            if let Some(last) = previous.replace(term) {
                self.count_pair((last, term), at);
            }
        }
        self.notes.words = words;
    }

    fn count(&mut self, word: &str, field: usize) -> u32 {
        let known = self.index.vocabulary.get(word).copied();
        let (id, new) = match known {
            Some(id) => {
                let postings = &mut self.index.terms[id as usize].postings;
                (id, postings.count(self.slot, field))
            }
            None => {
                let postings = Postings::new(self.slot, field);
                (self.index.name_term(word, postings), true)
            }
        };
        if new {
            self.notes.terms.push(id);
        }
        id
    }

    fn count_pair(&mut self, pair: (u32, u32), field: usize) {
        let new = match self.index.pairs.entry(pair) {
            Place::Occupied(mut postings) => postings.get_mut().count(self.slot, field),
            Place::Vacant(place) => {
                place.insert(Postings::new(self.slot, field));
                true
            }
        };
        if new {
            self.notes.pairs.push(pair);
        }
    }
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
