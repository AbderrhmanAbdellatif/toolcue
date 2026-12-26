use super::{Entry, Field, Hit, Index};
use crate::supply::{self, Evidence, Need, Question, Role, Side, Strength};
use crate::text;
use std::collections::HashMap;

/// How many steps back a chain is followed: the tool that gives an id may need one itself.
const STEPS: u32 = 2;
/// How many tools are looked at in one call, counting each as often as it is looked at. This
/// ends the work on odd definitions, such as a hundred ids that a thousand tools give.
const MOST_LOOKS: usize = 100_000;
/// A server with more tools than this that search all of it has no search of its own.
const MOST_SEARCHES: usize = 10;

/// A tool that supplies what another tool needs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub struct Supplier<'a> {
    /// The name of the tool.
    pub name: &'a str,
    /// The server of the tool, or an empty string.
    pub server: &'a str,
    /// The parameter that it supplies.
    pub param: &'a str,
    /// The name of the tool that needs this parameter. It is on the same server.
    pub needed_by: &'a str,
}

/// Which tools of a server speak of a thing, and which prefixes their names share.
#[derive(Clone, Default)]
pub(super) struct Supply {
    tools: HashMap<String, Vec<u32>>,
    prefixes: HashMap<String, u32>,
}

impl Supply {
    pub(super) fn add(&mut self, slot: u32, role: &Role) {
        for thing in role.things() {
            self.tools.entry(thing).or_default().push(slot);
        }
        if let Some(prefix) = role.prefix() {
            *self.prefixes.entry(prefix.to_string()).or_default() += 1;
        }
    }

    pub(super) fn remove(&mut self, slot: u32, role: &Role) {
        for thing in role.things() {
            if let Some(slots) = self.tools.get_mut(&thing) {
                slots.retain(|s| *s != slot);
                if slots.is_empty() {
                    self.tools.remove(&thing);
                }
            }
        }
        if let Some(prefix) = role.prefix() {
            if let Some(count) = self.prefixes.get_mut(prefix) {
                *count -= 1;
                if *count == 0 {
                    self.prefixes.remove(prefix);
                }
            }
        }
    }

    /// Whether other tools of the server start with this word too, as `jira_get_issue` does.
    fn is_prefix(&self, word: &str) -> bool {
        self.prefixes.get(word).is_some_and(|count| *count > 1)
    }
}

impl Index {
    /// The tools that supply what these tools need, at most `limit` of them.
    ///
    /// A search for "message the team that I am late" finds `send_message`, which needs
    /// a `channel_id`. The user never says one, and `list_channels`, which gives it,
    /// shares no word with the request. This finds such tools, from the names and
    /// schemas alone, on the same server and up to two steps back. Show them to the
    /// model after the hits.
    ///
    /// They list, search or read, as far as names and descriptions tell. The only
    /// others begin what is missing, such as `login` for a `session_id`. None of
    /// them is one of `hits`. What most of the hits need comes first, and ids weigh
    /// more than names and other values that a user often gives.
    ///
    /// ```
    /// use toolcue::{Index, Tool};
    ///
    /// let mut index = Index::new();
    /// index.add(
    ///     Tool::new("send_message")
    ///         .server("chat")
    ///         .description("Send a message.")
    ///         .param("channel_id", "Where to send it").required()
    ///         .param("text", "What to say").required(),
    /// );
    /// index.add(Tool::new("list_channels").server("chat").description("List all channels."));
    ///
    /// let hits = index.search("send a message to the team", 5);
    /// assert_eq!(hits.len(), 1);
    ///
    /// let suppliers = index.suppliers(&hits, 3);
    /// assert_eq!(suppliers[0].name, "list_channels");
    /// assert_eq!(suppliers[0].param, "channel_id");
    /// assert_eq!(suppliers[0].needed_by, "send_message");
    /// ```
    #[must_use]
    pub fn suppliers(&self, hits: &[Hit<'_>], limit: usize) -> Vec<Supplier<'_>> {
        self.suppliers_where(hits, limit, |_| true)
    }

    /// Like [`suppliers`](Index::suppliers), among the tools that `allowed` accepts.
    ///
    /// The score of the tools that `allowed` is asked about is zero.
    #[must_use]
    pub fn suppliers_where<F>(
        &self,
        hits: &[Hit<'_>],
        limit: usize,
        allowed: F,
    ) -> Vec<Supplier<'_>>
    where
        F: Fn(&Hit<'_>) -> bool,
    {
        let mut have: Vec<u32> = Vec::new();
        for hit in hits {
            match self.slot(hit.server, hit.name) {
                Some(slot) if !have.contains(&slot) => have.push(slot),
                _ => {}
            }
        }
        let mut chain = Chain {
            index: self,
            allowed,
            have,
            looks: MOST_LOOKS,
            found: Vec::new(),
            places: HashMap::new(),
            searches: HashMap::new(),
        };
        let mut slots = chain.have.clone();
        for steps in (1..=STEPS).rev() {
            slots = chain.follow(&slots, steps);
        }
        let mut votes: Vec<u32> = chain.found.iter().map(|f| f.votes).collect();
        votes.sort_unstable();
        votes.dedup();
        let with = |votes: u32| chain.found.iter().filter(move |f| f.votes == votes);
        let best = votes.into_iter().rev().flat_map(with);
        best.take(limit).map(|f| f.supplier).collect()
    }

    /// Whether the description of a tool has this word.
    fn mentions(&self, slot: u32, word: &str) -> bool {
        self.vocabulary
            .get(text::stem(word).as_ref())
            .and_then(|id| self.terms[*id as usize].postings.of(slot))
            .is_some_and(|p| p.counts[Field::Description as usize] > 0)
    }

    /// What is known about the tools of a server, from the first time that it is asked for.
    fn supply(&self, server: &str) -> Option<&Supply> {
        let tools = self.servers.get(server)?;
        let supply = tools.supply.get_or_init(|| {
            let mut supply = Supply::default();
            for slot in tools.slots.values() {
                if let Some(entry) = self.entry(*slot) {
                    supply.add(*slot, entry.role());
                }
            }
            supply
        });
        Some(supply)
    }
}

struct Found<'a> {
    votes: u32,
    supplier: Supplier<'a>,
}

struct Chain<'a, F> {
    index: &'a Index,
    allowed: F,
    have: Vec<u32>,
    /// How many looks at a tool are left.
    looks: usize,
    found: Vec<Found<'a>>,
    /// Where a tool stands in `found`.
    places: HashMap<u32, usize>,
    /// The tools of each server that search all of it.
    searches: HashMap<&'a str, Vec<u32>>,
}

impl<'a, F> Chain<'a, F>
where
    F: Fn(&Hit<'_>) -> bool,
{
    /// Adds the suppliers of these tools, and returns them once for each need.
    fn follow(&mut self, slots: &[u32], steps: u32) -> Vec<u32> {
        let index = self.index;
        let mut next = Vec::new();
        for &slot in slots {
            let Some(asker) = index.entry(slot) else {
                continue;
            };
            for need in &asker.role().needs {
                if self.looks == 0 {
                    return next;
                }
                let Some(best) = self.supplier(slot, asker, need) else {
                    continue;
                };
                let votes = steps * if need.strength == Strength::Id { 2 } else { 1 };
                self.vote(best, votes, asker, need);
                next.push(best);
            }
        }
        next
    }

    fn vote(&mut self, slot: u32, votes: u32, asker: &'a Entry, need: &'a Need) {
        if let Some(at) = self.places.get(&slot) {
            self.found[*at].votes += votes;
        } else if let Some(entry) = self.index.entry(slot) {
            self.places.insert(slot, self.found.len());
            self.found.push(Found {
                votes,
                supplier: Supplier {
                    name: &entry.tool.name,
                    server: &entry.tool.server,
                    param: &need.param,
                    needed_by: &asker.tool.name,
                },
            });
        }
    }

    /// The best supplier of a need, or none when one of the hits supplies it already.
    fn supplier(&mut self, slot: u32, asker: &'a Entry, need: &'a Need) -> Option<u32> {
        let named: Vec<u32> = need
            .named
            .iter()
            .filter_map(|name| self.named(slot, asker, name))
            .collect();
        if let Some(first) = named.first() {
            return self.lacks(&named).then_some(*first);
        }
        for evidence in Evidence::ALL {
            if evidence != Evidence::Lists && need.strength != Strength::Id {
                break;
            }
            let guesses = match evidence {
                Evidence::Searches => 1,
                _ => need.things.len().max(1),
            };
            for guess in 0..guesses {
                if self.looks == 0 {
                    return None;
                }
                let question = Question {
                    asker: self.side(asker),
                    need,
                    thing: need.things.get(guess).map_or("", String::as_str),
                    evidence,
                    flat: asker.tool.server.is_empty(),
                };
                let found = self.answers(slot, asker, &question);
                if let Some((_, _, best)) = found.iter().min() {
                    let slots: Vec<u32> = found.iter().map(|(_, _, slot)| *slot).collect();
                    return self.lacks(&slots).then_some(*best);
                }
            }
        }
        None
    }

    fn lacks(&self, slots: &[u32]) -> bool {
        !slots.iter().any(|slot| self.have.contains(slot))
    }

    fn side(&self, entry: &'a Entry) -> Side<'a> {
        let role = entry.role();
        let first = role.first();
        let supply = self.index.supply(&entry.tool.server);
        let is_prefix = supply.is_some_and(|supply| supply.is_prefix(first));
        Side {
            role,
            prefix: if is_prefix { first } else { "" },
        }
    }

    fn look(&mut self, tools: usize) {
        self.looks = self.looks.saturating_sub(tools);
    }

    /// The tool of the same server that a description names.
    fn named(&mut self, slot: u32, asker: &Entry, name: &str) -> Option<u32> {
        let slots = self.index.names.get(name)?;
        self.look(slots.len());
        let fits = |other: u32| {
            let Some(entry) = self.index.entry(other).filter(|_| other != slot) else {
                return false;
            };
            entry.tool.server == asker.tool.server
                && !entry.role().acts()
                && text::compact(&entry.tool.name) == name
                && (self.allowed)(&entry.hit(0.0, false))
        };
        let entries = slots.iter().copied().filter(|other| fits(*other));
        entries.min_by_key(|other| self.index.entry(*other).map(|e| e.tool.name.as_str()))
    }

    /// The tools that answer a question, each with its cost and its name.
    fn answers(
        &mut self,
        slot: u32,
        asker: &'a Entry,
        question: &Question<'a>,
    ) -> Vec<(i32, &'a str, u32)> {
        let index = self.index;
        let server = asker.tool.server.as_str();
        let is_list = question.evidence == Evidence::Lists;
        let joined = question.need.joined.as_deref().filter(|_| is_list);
        let words = [Some(question.thing), joined].into_iter().flatten();
        let mut slots: Vec<u32> = index.supply(server).map_or_else(Vec::new, |supply| {
            let tools = words.filter_map(|word| supply.tools.get(word));
            tools.flatten().copied().collect()
        });
        slots.extend(self.searches(server));
        slots.sort_unstable();
        slots.dedup();
        self.look(slots.len());
        let mut found = Vec::new();
        for other in slots {
            let Some(entry) = index.entry(other).filter(|_| other != slot) else {
                continue;
            };
            if !(self.allowed)(&entry.hit(0.0, false)) {
                continue;
            }
            let searches = self.searches[server].contains(&other);
            let mentions = || index.mentions(other, question.thing);
            if let Some(score) = question.score(self.side(entry), searches, mentions) {
                found.push((-score, entry.tool.name.as_str(), other));
            }
        }
        found
    }

    fn searches(&mut self, server: &'a str) -> &[u32] {
        let index = self.index;
        self.searches.entry(server).or_insert_with(|| {
            let own = supply::words(server);
            let supply = index.supply(server);
            let is_prefix = |word: &str| supply.is_some_and(|supply| supply.is_prefix(word));
            let known = |word: &str| own.iter().any(|w| w == word) || is_prefix(word);
            let tools = index.servers.get(server).filter(|_| !server.is_empty());
            let found: Vec<u32> = tools
                .into_iter()
                .flat_map(|tools| tools.slots.values().copied())
                .filter(|slot| index.entry(*slot).is_some_and(|e| e.role().searches(known)))
                .collect();
            if found.len() > MOST_SEARCHES {
                return Vec::new();
            }
            found
        })
    }
}
