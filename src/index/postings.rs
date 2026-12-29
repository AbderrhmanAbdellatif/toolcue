use super::{Counts, FIELDS};
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::sync::{Mutex, MutexGuard, OnceLock, PoisonError};

/// A tool that has a word, or two neighboring words, and how often each of its parts has it.
#[derive(Clone)]
pub(super) struct Posting {
    pub(super) slot: u32,
    pub(super) counts: Counts,
}

impl Posting {
    fn first(slot: u32, field: usize) -> Self {
        let mut counts = [0; FIELDS];
        counts[field] = 1;
        Posting { slot, counts }
    }
}

/// The tools that have a word. Most words are in one tool only.
#[derive(Clone)]
pub(super) enum Postings {
    One(Posting),
    Many(Vec<Posting>),
}

impl Postings {
    pub(super) fn new(slot: u32, field: usize) -> Self {
        Postings::One(Posting::first(slot, field))
    }

    pub(super) fn all(&self) -> &[Posting] {
        match self {
            Postings::One(posting) => std::slice::from_ref(posting),
            Postings::Many(postings) => postings,
        }
    }

    pub(super) fn of(&self, slot: u32) -> Option<&Posting> {
        self.all().iter().find(|posting| posting.slot == slot)
    }

    /// Counts the word once more for the tool that is being added. Returns whether it is the
    /// first time.
    pub(super) fn count(&mut self, slot: u32, field: usize) -> bool {
        let last = match self {
            Postings::One(posting) => Some(posting),
            Postings::Many(postings) => postings.last_mut(),
        };
        if let Some(last) = last.filter(|last| last.slot == slot) {
            last.counts[field] = last.counts[field].saturating_add(1);
            return false;
        }
        let new = Posting::first(slot, field);
        match self {
            Postings::One(posting) => *self = Postings::Many(vec![posting.clone(), new]),
            Postings::Many(postings) => postings.push(new),
        }
        true
    }

    /// Forgets the tools that are gone. Returns whether none is left.
    pub(super) fn remove(&mut self, is_gone: impl Fn(u32) -> bool) -> bool {
        match self {
            Postings::One(posting) if is_gone(posting.slot) => *self = Postings::Many(Vec::new()),
            Postings::One(_) => {}
            Postings::Many(postings) => postings.retain(|posting| !is_gone(posting.slot)),
        }
        self.all().is_empty()
    }
}

/// What each tool gets for a word, before the rarity of the word counts. They are the same
/// until a tool comes or goes, so a search keeps them for the next one.
#[derive(Default)]
pub(super) struct Shares(OnceLock<Box<[(u32, f32)]>>);

impl Clone for Shares {
    /// A copy of the index makes its own.
    fn clone(&self) -> Self {
        Shares::default()
    }
}

/// The numbers of the words that have [`Shares`].
#[derive(Default)]
pub(super) struct Shared(Mutex<Vec<u32>>);

impl Clone for Shared {
    fn clone(&self) -> Self {
        Shared::default()
    }
}

impl Shared {
    fn words(&self) -> MutexGuard<'_, Vec<u32>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn get<'a>(
        &self,
        word: u32,
        shares: &'a Shares,
        make: impl FnOnce() -> Box<[(u32, f32)]>,
    ) -> &'a [(u32, f32)] {
        shares.0.get_or_init(|| {
            self.words().push(word);
            make()
        })
    }

    pub(super) fn take(&mut self) -> Vec<u32> {
        std::mem::take(self.0.get_mut().unwrap_or_else(PoisonError::into_inner))
    }
}

/// Hashes the numbers of two words. Each index starts from another number, so nobody can
/// write tools whose pairs all meet in one place.
#[derive(Clone)]
pub(super) struct PairHash(u64);

impl Default for PairHash {
    fn default() -> Self {
        PairHash(RandomState::new().build_hasher().finish())
    }
}

impl BuildHasher for PairHash {
    type Hasher = PairHasher;

    fn build_hasher(&self) -> PairHasher {
        PairHasher(self.0)
    }
}

pub(super) struct PairHasher(u64);

impl Hasher for PairHasher {
    fn write(&mut self, bytes: &[u8]) {
        for byte in bytes {
            self.write_u32(u32::from(*byte));
        }
    }

    fn write_u32(&mut self, number: u32) {
        const ODD: u128 = 0x9E37_79B9_7F4A_7C15;
        let wide = u128::from(self.0 ^ u64::from(number)) * ODD;
        self.0 = (wide >> 64) as u64 ^ wide as u64;
    }

    fn finish(&self) -> u64 {
        self.0
    }
}
