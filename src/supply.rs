//! Which tool supplies what another tool needs, read from names and schemas.

use crate::text;
use crate::tool::{Param, Tool};

/// Words that end the name of an id.
const IDS: &[&str] = &[
    "arn",
    "cid",
    "eid",
    "fid",
    "gid",
    "guid",
    "handle",
    "hash",
    "id",
    "identifier",
    "ids",
    "iid",
    "jid",
    "mid",
    "nid",
    "oid",
    "pid",
    "rid",
    "sha",
    "sid",
    "slug",
    "tid",
    "uid",
    "urn",
    "uuid",
    "vid",
];
/// Words that end the name of something that points at a thing, though not always.
const LABELS: &[&str] = &[
    "code", "key", "name", "no", "num", "number", "ref", "title", "uri", "version",
];
const FIND: &[&str] = &[
    "browse", "discover", "find", "finder", "lookup", "match", "search", "searcher",
];
const READ: &[&str] = &[
    "describe",
    "enumerate",
    "fetch",
    "get",
    "getter",
    "list",
    "load",
    "read",
    "resolve",
    "retrieve",
    "show",
    "view",
];
const LIST: &[&str] = &["enumerate", "list"];
const LOG_IN: &[&str] = &["authenticate", "login"];
/// Verbs of tools that do something else than find or read.
const ACT: &[&str] = &[
    "add",
    "analyze",
    "append",
    "apply",
    "approve",
    "archive",
    "assign",
    "attach",
    "authenticate",
    "ban",
    "begin",
    "block",
    "book",
    "build",
    "buy",
    "calculate",
    "cancel",
    "change",
    "check",
    "clear",
    "close",
    "compare",
    "complete",
    "compute",
    "connect",
    "convert",
    "copy",
    "count",
    "create",
    "delete",
    "demote",
    "detach",
    "disable",
    "dismiss",
    "download",
    "duplicate",
    "edit",
    "enable",
    "erase",
    "exchange",
    "execute",
    "export",
    "extract",
    "follow",
    "force",
    "fork",
    "forward",
    "generate",
    "grant",
    "hide",
    "import",
    "insert",
    "install",
    "invite",
    "invoke",
    "join",
    "launch",
    "leave",
    "link",
    "lock",
    "login",
    "logout",
    "make",
    "manage",
    "mark",
    "merge",
    "modify",
    "move",
    "mute",
    "open",
    "patch",
    "pin",
    "place",
    "play",
    "post",
    "prepare",
    "promote",
    "protect",
    "publish",
    "purchase",
    "push",
    "put",
    "query",
    "register",
    "reject",
    "remove",
    "rename",
    "render",
    "reply",
    "rerun",
    "retry",
    "return",
    "revoke",
    "rotate",
    "run",
    "save",
    "schedule",
    "sell",
    "send",
    "set",
    "share",
    "star",
    "start",
    "stop",
    "submit",
    "subscribe",
    "summarize",
    "test",
    "toggle",
    "transfer",
    "translate",
    "trigger",
    "unarchive",
    "unassign",
    "unban",
    "unblock",
    "unfollow",
    "unhide",
    "unlink",
    "unlock",
    "unmute",
    "unpin",
    "unprotect",
    "unstar",
    "unsubscribe",
    "update",
    "upgrade",
    "upload",
    "validate",
    "verify",
    "wait",
    "watch",
    "write",
];
/// Verbs that are often nouns, as in `search_posts` and `post_search`.
const ALSO_NOUNS: &[&str] = &[
    "block", "book", "build", "check", "count", "force", "fork", "leave", "link", "merge", "pin",
    "place", "play", "post", "put", "query", "return", "run", "schedule", "star", "test", "wait",
    "watch",
];
const MAKE: &[&str] = &["create", "generate", "import", "insert", "make", "register"];
/// Verbs of tools that begin something.
const BEGIN: &[&str] = &[
    "begin", "connect", "execute", "launch", "open", "run", "start", "submit",
];
/// Things that exist only after a tool began them.
const HANDLES: &[&str] = &["connection", "execution", "query", "sandbox", "session"];
const FILLERS: &[&str] = &["a", "all", "an", "and", "me", "my", "of", "or", "the", "to"];
const PREPOSITIONS: &[&str] = &[
    "at", "by", "for", "from", "in", "of", "on", "to", "using", "via", "with",
];
/// Words before the thing that a parameter is about, as in `source_sheet`.
const ROLES: &[&str] = &[
    "base",
    "current",
    "default",
    "destination",
    "from",
    "head",
    "parent",
    "source",
    "target",
    "to",
];
/// Endings that do not change what a tool is about, as in `get_order_details`.
const VIEWS: &[&str] = &[
    "data",
    "detail",
    "detailed",
    "history",
    "info",
    "information",
    "name",
    "overview",
    "summary",
];
/// Parameters that a user fills in, not another tool.
const VALUES: &[&str] = &[
    "after",
    "answer",
    "before",
    "body",
    "command",
    "comment",
    "content",
    "count",
    "cursor",
    "data",
    "date",
    "description",
    "expression",
    "filter",
    "format",
    "input",
    "keyword",
    "language",
    "limit",
    "message",
    "name",
    "note",
    "offset",
    "output",
    "page",
    "path",
    "pattern",
    "prompt",
    "q",
    "query",
    "question",
    "reason",
    "script",
    "since",
    "size",
    "sort",
    "status",
    "subject",
    "term",
    "text",
    "time",
    "title",
    "type",
    "until",
    "url",
    "value",
];
/// Parameters of tools that turn a text into the thing it names.
const TEXTS: &[&str] = &[
    "address", "email", "filter", "keyword", "name", "pattern", "phrase", "q", "query", "question",
    "search", "term", "text", "title", "username",
];
/// Fields of a result that hold other things.
const WRAPPERS: &[&str] = &[
    "content", "data", "detail", "edge", "entry", "hit", "info", "item", "list", "match", "node",
    "object", "output", "record", "response", "result", "row", "value",
];
/// Parameters of tools that do several things, chosen by name.
const MODES: &[&str] = &["action", "method", "operation"];
/// Some names end in this word, as `search_files_tool` does.
const TOOL: &str = "tool";
const SESSION: &str = "session";

// The limits below are larger than anything in 20,000 real tools. They keep a server with odd
// definitions from taking the time of others.

/// How many words of a name are read, and how many tokens of a description.
const LEAD: usize = 40;
/// How much of a text is searched for these words, in characters.
const MOST_CHARS: usize = 1000;
/// How many parameters of a tool are read, in the order of their names.
const MOST_PARAMS: usize = 100;
/// How many names of other tools in one description are followed.
const MOST_NAMED: usize = 100;

fn is(word: &str, list: &[&str]) -> bool {
    list.binary_search(&word).is_ok()
}

fn is_verb(word: &str) -> bool {
    is(word, FIND) || is(word, READ) || is(word, ACT)
}

/// Short forms, other words for the same thing, and plurals that the rules for endings get wrong.
fn written_out(word: &str) -> Option<&'static str> {
    Some(match word {
        "alia" | "aliase" => "alias",
        "app" => "application",
        "assignee" | "member" | "participant" => "user",
        "cach" => "cache",
        "config" => "configuration",
        "db" => "database",
        "dir" => "directory",
        "doc" => "document",
        "env" => "environment",
        "guild" => "server",
        "hook" => "webhook",
        "img" => "image",
        "msg" => "message",
        "org" | "organisation" => "organization",
        "people" => "person",
        "repo" => "repository",
        "statuse" => "status",
        "uris" => "uri",
        _ => return None,
    })
}

/// The word in the form used for comparing: singular and written out.
fn plain(word: &str) -> String {
    let word = text::singular(word);
    written_out(&word).map_or_else(|| word.into_owned(), str::to_string)
}

fn is_plural(word: &str) -> bool {
    let one = text::singular(word);
    one != word && written_out(&one) != Some(word)
}

/// The words of a text as they stand. The end of `userIDs` is one word.
fn split(text: &str) -> Vec<String> {
    let end = text.char_indices().nth(MOST_CHARS);
    let start = end.map_or(text, |(at, _)| &text[..at]);
    let mut words: Vec<String> = Vec::new();
    for word in text::split(start).iter().filter(|w| !w.compound) {
        match words.last_mut() {
            Some(last) if last == "i" && word.text == "ds" => *last = "ids".to_string(),
            _ => words.push(word.text.to_string()),
        }
    }
    words
}

fn split_name(name: &str) -> Vec<String> {
    let mut words = split(name);
    words.truncate(LEAD);
    words
}

/// The words of a name in the form used for comparing.
pub(crate) fn words(name: &str) -> Vec<String> {
    split_name(name).iter().map(|word| plain(word)).collect()
}

fn has(words: &[String], word: &str) -> bool {
    words.iter().any(|w| w == word)
}

fn is_noun(word: &str) -> bool {
    !is(word, IDS) && !is(word, FILLERS) && !is(word, PREPOSITIONS)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Kind {
    /// Finds things by a text.
    Find,
    /// Lists or reads things.
    Read,
    /// Does something else, or does not say what.
    Other,
}

/// The things that a part of a tool name speaks of, such as "pull request".
#[derive(Clone, Debug)]
pub(crate) struct Phrase {
    words: Vec<String>,
    /// How many of the words are left without endings such as "details".
    core: usize,
    /// Whether the tool gives many of these things.
    many: bool,
}

impl Phrase {
    pub(crate) fn core(&self) -> &[String] {
        &self.words[..self.core]
    }

    /// What the phrase is about: "comment" in "issue comment".
    pub(crate) fn head(&self) -> &str {
        &self.words[self.core - 1]
    }

    fn last(&self) -> &str {
        &self.words[self.words.len() - 1]
    }

    /// The ends of the phrase, each written as one word.
    pub(crate) fn ends(&self) -> impl Iterator<Item = String> + '_ {
        let whole = (self.core < self.words.len()).then_some(self.words.as_slice());
        [Some(self.core()), whole]
            .into_iter()
            .flatten()
            .flat_map(|words| (0..words.len()).map(|from| words[from..].concat()))
    }

    /// Whether the tool gives many of the thing: "issue" for `list_issues`, and "pull" for
    /// `list_pull_requests` where the tool that asks speaks of pull requests too.
    fn gives(&self, thing: &str, follow: &[String]) -> bool {
        let pair = self.core > 1 && self.words[self.core - 2] == thing;
        self.many && (self.head() == thing || (pair && has(follow, self.head())))
    }
}

/// How sure it is that a parameter comes from another tool.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Strength {
    /// A noun, such as `branch`.
    Noun,
    /// The name or number of something, such as `issue_number`.
    Label,
    /// An id.
    Id,
}

/// A parameter that another tool may supply.
#[derive(Clone, Debug)]
pub(crate) struct Need {
    pub(crate) param: String,
    pub(crate) strength: Strength,
    /// What it points at, best guess first.
    pub(crate) things: Vec<String>,
    /// The words of the thing as one word, when there are several.
    pub(crate) joined: Option<String>,
    /// Names in its description that may be tools, compacted.
    pub(crate) named: Vec<String>,
    /// The words that follow the thing in the tool name or in the description.
    follow: Vec<String>,
    words: Vec<String>,
}

impl Need {
    /// The first guess, or an empty string.
    pub(crate) fn thing(&self) -> &str {
        self.things.first().map_or("", String::as_str)
    }

    fn is_for(&self, thing: &str) -> bool {
        !thing.is_empty() && self.thing() == thing
    }
}

/// A parameter that a call must give, with the words of its name.
struct Asked<'a> {
    param: &'a Param,
    raw: Vec<String>,
    words: Vec<String>,
}

impl<'a> Asked<'a> {
    fn read(param: &'a Param) -> Self {
        let raw = split_name(&param.name);
        let words = raw.iter().map(|word| plain(word)).collect();
        Asked { param, raw, words }
    }

    fn is_text(&self) -> bool {
        self.words.last().is_some_and(|w| is(w, TEXTS))
    }

    /// The name as one word, unless it says only "id".
    fn joined(&self) -> Option<String> {
        let says = self.words.iter().any(|w| !is(w, IDS));
        says.then(|| self.words.concat())
    }
}

/// What a tool gives and needs, read from its name and its schemas.
#[derive(Clone, Debug)]
pub(crate) struct Role {
    kind: Kind,
    words: Vec<String>,
    verb: Option<usize>,
    phrases: Vec<Phrase>,
    nouns: Vec<String>,
    /// Things whose ids its result holds, sorted.
    holds: Vec<String>,
    /// The parameters that a call must give, each as one word.
    takes: Vec<String>,
    /// Whether a call must give a text.
    asks: bool,
    pub(crate) needs: Vec<Need>,
}

/// Why a tool is taken for a supplier, strongest first.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Evidence {
    /// It finds or lists the thing.
    Lists,
    /// Its result holds the id.
    Holds,
    /// It gets one such thing.
    Gets,
    /// It is the search of the server.
    Searches,
    /// It begins the thing, such as a session.
    Begins,
}

impl Evidence {
    pub(crate) const ALL: [Evidence; 5] = [
        Evidence::Lists,
        Evidence::Holds,
        Evidence::Gets,
        Evidence::Searches,
        Evidence::Begins,
    ];
}

impl Role {
    pub(crate) fn read(tool: &Tool) -> Self {
        let raw = split_name(&tool.name);
        let words: Vec<String> = raw.iter().map(|word| plain(word)).collect();
        let any_required = tool.params.iter().any(|p| p.required && !p.nested);
        let asked = first_params(tool, any_required);
        let asked: Vec<Asked> = asked.into_iter().map(Asked::read).collect();
        let verb = verb_at(&words);
        let action = verb.map_or("", |at| words[at].as_str());
        let has_modes = verb.is_none() && tool.params.iter().any(has_mode);
        let told = match verb {
            None => first_word(&tool.description),
            Some(_) => String::new(),
        };
        let does = |list: &[&str]| is(action, list) || is(&told, list);
        let kind = if is(action, ACT) || also_acts(&words) {
            Kind::Other
        } else if does(FIND) {
            Kind::Find
        } else if does(READ) || told == "return" || has_modes {
            Kind::Read
        } else {
            Kind::Other
        };
        let start = if after_method(&words) { 2 } else { 0 };
        let places: Vec<usize> = (start..words.len())
            .filter(|at| Some(*at) != verb)
            .collect();
        let lists = kind == Kind::Find || does(LIST) || has(&words, "all") || has_modes;
        let phrases = phrases(&words, &places)
            .into_iter()
            .map(|places| {
                let is_view = |at: &&usize| is(&words[**at], VIEWS) || raw[**at] == TOOL;
                let views = places.iter().rev().take_while(is_view).count();
                let core = places.len() - views.min(places.len() - 1);
                Phrase {
                    many: kind != Kind::Other && (lists || is_plural(&raw[places[core - 1]])),
                    core,
                    words: places.iter().map(|at| words[*at].clone()).collect(),
                }
            })
            .collect();
        let nouns = places.iter().map(|at| &words[*at]);
        let mut role = Role {
            kind,
            verb,
            phrases,
            nouns: nouns.filter(|w| is_noun(w)).cloned().collect(),
            holds: match kind {
                Kind::Other => Vec::new(),
                _ => tool.holds.clone(),
            },
            takes: Vec::new(),
            asks: any_required && asked.iter().any(Asked::is_text),
            needs: Vec::new(),
            words,
        };
        if any_required || !role.phrases.iter().any(|p| p.many) {
            role.takes = asked.iter().filter_map(Asked::joined).collect();
        }
        if any_required || !(kind == Kind::Find || is(role.action(), LIST)) {
            role.needs = role.needed(asked, any_required);
        }
        role
    }

    /// The words under which the tool is looked up as a supplier.
    pub(crate) fn things(&self) -> Vec<String> {
        let mut words = Vec::new();
        for phrase in &self.phrases {
            if self.kind != Kind::Other {
                words.extend(phrase.core().iter().cloned().chain(phrase.ends()));
            } else if self.begins(phrase.head()) {
                words.push(phrase.head().to_string());
            }
        }
        if self.begins(SESSION) {
            words.push(SESSION.to_string());
        }
        let mut things = self.holds.clone();
        for word in words {
            if !things.contains(&word) {
                things.push(word);
            }
        }
        things
    }

    /// The first word of a name such as `jira_get_issue`.
    pub(crate) fn prefix(&self) -> Option<&str> {
        let first = self.first();
        (self.verb == Some(1) && self.words.len() > 2 && !is_verb(first)).then_some(first)
    }

    pub(crate) fn first(&self) -> &str {
        self.words.first().map_or("", String::as_str)
    }

    /// Whether the tool does something else than find or read.
    pub(crate) fn acts(&self) -> bool {
        is(self.action(), ACT)
    }

    /// Whether the tool searches a whole server: its name has no noun that `known` rejects.
    pub(crate) fn searches(&self, known: impl Fn(&str) -> bool) -> bool {
        self.kind == Kind::Find && self.nouns.iter().all(|w| known(w) || w == TOOL)
    }

    fn is_about(&self, thing: &str) -> bool {
        self.phrases.iter().any(|p| p.head() == thing)
    }

    /// Whether the tool begins such a thing, as `start_query` and `login` do.
    fn begins(&self, thing: &str) -> bool {
        let action = self.action();
        let begins = is(action, BEGIN) || is(action, MAKE);
        (begins && is(thing, HANDLES) && self.is_about(thing))
            || (thing == SESSION && is(action, LOG_IN))
    }

    fn action(&self) -> &str {
        self.verb.map_or("", |at| self.words[at].as_str())
    }

    /// The parameters that a call must give. Where none is required, these are its ids.
    fn needed(&self, asked: Vec<Asked<'_>>, any_required: bool) -> Vec<Need> {
        let all = self.phrases.iter().flat_map(|p| p.core().iter().rev());
        let listed: Vec<&str> = self
            .phrases
            .iter()
            .filter(|p| p.many)
            .map(Phrase::head)
            .collect();
        let mut own: Vec<String> = all
            .clone()
            .filter(|w| !listed.contains(&w.as_str()))
            .cloned()
            .collect();
        if own.is_empty() {
            own = all.cloned().collect();
        }
        let mut needs: Vec<Need> = asked
            .into_iter()
            .filter_map(|asked| self.need(asked, &own))
            .filter(|need| any_required || !listed.contains(&need.thing()))
            .collect();
        needs.shrink_to_fit();
        needs
    }

    fn need(&self, asked: Asked<'_>, own: &[String]) -> Option<Need> {
        let Asked { param, raw, words } = asked;
        let last = words.last()?;
        let mut phrase: Vec<String> = words.iter().filter(|w| is_noun(w)).cloned().collect();
        let thing = phrase.iter().rfind(|w| !is(w, LABELS)).cloned();
        while phrase.len() > 1 && is(&phrase[0], ROLES) {
            phrase.remove(0);
        }
        let alone = words.len() == 1;
        let is_id =
            is(last, IDS) || (alone && last == "uri") || (words.len() == 2 && is(&words[0], IDS));
        let (mut strength, mut things) = if is_id {
            let label = phrase.last().filter(|w| is(w, LABELS)).cloned();
            let mut things: Vec<String> = label.into_iter().collect();
            match thing {
                Some(thing) => things.push(thing),
                None if alone && last == "pid" => things.push("process".to_string()),
                None => things.extend_from_slice(own),
            }
            (Strength::Id, things)
        } else if !param.required || param.fixed || words[0] == "new" {
            return None;
        } else if !alone && is(last, LABELS) {
            let thing = thing.filter(|t| !is(t, VALUES));
            (Strength::Label, thing.into_iter().collect())
        } else if phrase.len() == 1 && !is(last, VALUES) && written_out(raw.last()?).is_none() {
            (Strength::Noun, phrase.clone())
        } else {
            (Strength::Noun, Vec::new())
        };
        let about = if things.is_empty() {
            Vec::new()
        } else {
            lead(&param.description)
        };
        let (said, others): (Vec<String>, Vec<String>) =
            things.into_iter().partition(|w| has(&about, w));
        things = said;
        things.extend(others);
        if things.first().is_some_and(|t| self.makes(t, strength)) {
            things.clear();
            strength = Strength::Noun;
        }
        let named = names_in(&param.description);
        let joined = (phrase.len() > 1).then(|| phrase.concat());
        if things.is_empty() && named.is_empty() && joined.is_none() && strength != Strength::Id {
            return None;
        }
        let follow = [&self.nouns, &about]
            .iter()
            .flat_map(|words| words.windows(2))
            .filter(|pair| things.first() == Some(&pair[0]))
            .map(|pair| pair[1].clone())
            .collect();
        Some(Need {
            param: param.name.clone(),
            strength,
            things,
            joined,
            named,
            follow,
            words,
        })
    }

    /// Whether a call of this tool brings the thing into being, so that no other tool has it.
    fn makes(&self, thing: &str, strength: Strength) -> bool {
        let action = self.action();
        (is(action, MAKE) || (action == "add" && strength == Strength::Noun))
            && self.phrases.iter().any(|p| p.last() == thing)
    }
}

/// A tool as seen on its server.
#[derive(Clone, Copy)]
pub(crate) struct Side<'a> {
    pub(crate) role: &'a Role,
    /// The start of the name that other tools of the server share, or an empty string.
    pub(crate) prefix: &'a str,
}

impl<'a> Side<'a> {
    fn nouns(self) -> impl Iterator<Item = &'a str> {
        let nouns = &self.role.nouns;
        let own = nouns.first().is_some_and(|w| w == self.prefix);
        nouns.iter().skip(usize::from(own)).map(String::as_str)
    }

    /// The noun right before a thing: "issue" for the comment in `update_issue_comment`.
    fn owner(self, thing: &str) -> &'a str {
        let role = self.role;
        let before = role
            .words
            .iter()
            .position(|w| w == thing)
            .and_then(|at| at.checked_sub(1));
        let Some(at) = before else {
            return "";
        };
        let word = role.words[at].as_str();
        let is_link = is(word, FILLERS) || is(word, PREPOSITIONS);
        let is_action = role.verb == Some(at) || (is_verb(word) && !is(word, ALSO_NOUNS));
        if is_link || is_action || word == self.prefix {
            ""
        } else {
            word
        }
    }
}

/// What one tool asks of the others.
pub(crate) struct Question<'a> {
    pub(crate) asker: Side<'a>,
    pub(crate) need: &'a Need,
    pub(crate) thing: &'a str,
    pub(crate) evidence: Evidence,
    /// Whether the tools have no server. A prefix is then the only sign of one.
    pub(crate) flat: bool,
}

impl Question<'_> {
    /// How well a tool answers, or none when it does not.
    ///
    /// `searches` tells whether the tool searches the whole server, and `mentions` whether its
    /// description speaks of the thing.
    pub(crate) fn score(
        &self,
        tool: Side<'_>,
        searches: bool,
        mentions: impl Fn() -> bool,
    ) -> Option<i32> {
        let (need, thing, role) = (self.need, self.thing, tool.role);
        let fits = match self.evidence {
            Evidence::Lists => {
                let is_same = |joined: &String| {
                    role.kind != Kind::Other
                        && role
                            .phrases
                            .iter()
                            .any(|p| p.ends().any(|end| end == *joined))
                };
                role.phrases.iter().any(|p| p.gives(thing, &need.follow))
                    || need.joined.as_ref().is_some_and(is_same)
                    || (searches && need.strength > Strength::Noun && mentions())
            }
            Evidence::Holds => {
                let is_thing = |held: &String| held.as_str().cmp(thing);
                role.holds.binary_search_by(is_thing).is_ok()
            }
            Evidence::Gets => role.kind == Kind::Read && role.is_about(thing),
            Evidence::Searches => searches,
            Evidence::Begins => role.begins(thing),
        };
        let needs_it = |other: &Need| {
            other.strength == Strength::Id
                && (other.is_for(thing) || need.joined.as_deref().is_some_and(|j| other.is_for(j)))
        };
        if !fits || has(&role.takes, &need.words.concat()) || role.needs.iter().any(needs_it) {
            return None;
        }
        let shares = !tool.prefix.is_empty() && tool.prefix == self.asker.prefix;
        let differs = !shares && !tool.prefix.is_empty() && !self.asker.prefix.is_empty();
        if (differs && self.flat) || self.is_of_another(tool) {
            return None;
        }
        let mine: Vec<&str> = self
            .asker
            .nouns()
            .chain(need.words.iter().map(String::as_str))
            .collect();
        let mut theirs: Vec<&str> = Vec::new();
        for word in tool.nouns().filter(|w| *w != thing) {
            if !theirs.contains(&word) {
                theirs.push(word);
            }
        }
        let is_core = |w: &str| role.phrases.iter().any(|p| has(p.core(), w));
        let near = theirs.iter().filter(|w| mine.contains(w)).count();
        let far = theirs
            .iter()
            .filter(|w| !mine.contains(w) && is_core(w))
            .count();
        let mut score = near as i32;
        if self.evidence != Evidence::Holds {
            score -= far as i32;
        }
        if searches || role.is_about(thing) {
            score += 2;
        }
        score += i32::from(shares) - i32::from(differs);
        Some(score + i32::from(role.asks) + i32::from(role.phrases.iter().any(|p| p.many)))
    }

    /// Whether both names speak of the thing, but of another owner: the comments of a
    /// discussion do not help to update the comment of an issue.
    fn is_of_another(&self, tool: Side<'_>) -> bool {
        let (mine, theirs) = (self.asker.owner(self.thing), tool.owner(self.thing));
        !mine.is_empty() && mine != theirs && tool.role.needs.iter().any(|need| need.is_for(theirs))
    }
}

/// Where the verb of a name stands. Words such as "post" count when there is no other.
fn verb_at(words: &[String]) -> Option<usize> {
    if after_method(words) {
        return Some(1);
    }
    words
        .iter()
        .position(|w| is_verb(w) && !is(w, ALSO_NOUNS))
        .or_else(|| {
            words
                .windows(2)
                .position(|pair| is(&pair[0], ALSO_NOUNS) && !is(&pair[1], VIEWS))
        })
}

/// Whether the name starts with an HTTP method and a search, as `post-search` does.
fn after_method(words: &[String]) -> bool {
    words.len() > 1 && is(&words[0], &["get", "post"]) && is(&words[1], FIND)
}

/// Whether the name joins another verb, as `find_or_create_user` does.
fn also_acts(words: &[String]) -> bool {
    words
        .windows(2)
        .any(|pair| is(&pair[0], &["and", "or"]) && is(&pair[1], ACT))
}

/// Whether a parameter chooses what the tool does.
fn has_mode(param: &Param) -> bool {
    !param.nested
        && MODES
            .iter()
            .any(|mode| param.name.eq_ignore_ascii_case(mode))
}

/// The noun phrases of a name, up to the first preposition after one.
fn phrases(words: &[String], places: &[usize]) -> Vec<Vec<usize>> {
    let mut found: Vec<Vec<usize>> = vec![Vec::new()];
    for &at in places {
        let word = words[at].as_str();
        if is(word, PREPOSITIONS) && found.iter().any(|p| !p.is_empty()) {
            break;
        }
        if is(word, &["and", "or"]) {
            found.push(Vec::new());
        } else if let (true, Some(phrase)) = (is_noun(word), found.last_mut()) {
            phrase.push(at);
        }
    }
    found.retain(|p| !p.is_empty());
    found
}

/// The first word of a description: "list" for "Lists all orders".
fn first_word(description: &str) -> String {
    let mut words = description.split_whitespace().map(split);
    let first = words.find_map(|words| words.into_iter().next());
    first.map_or_else(String::new, |word| text::singular(&word).into_owned())
}

/// The first words of a description.
fn lead(description: &str) -> Vec<String> {
    let start: Vec<&str> = description.split_whitespace().take(LEAD).collect();
    let words = split(&start.join(" "));
    words.iter().map(|word| plain(word)).collect()
}

/// The required parameters of a tool or the optional ones, by name.
fn first_params(tool: &Tool, required: bool) -> Vec<&Param> {
    let mut first: Vec<&Param> = Vec::new();
    let params = tool.params.iter();
    for param in params.filter(|p| !p.nested && p.required == required) {
        let at = first.partition_point(|other| other.name <= param.name);
        if at < MOST_PARAMS {
            first.insert(at, param);
            first.truncate(MOST_PARAMS);
        }
    }
    first
}

/// The things whose id or list a field of a result holds, such as "channel" for
/// `channels[].id`. `parents` are the names of the fields around it, nearest first.
pub(crate) fn held<'a>(
    name: &str,
    is_list: bool,
    mut parents: impl Iterator<Item = &'a str>,
) -> Vec<String> {
    let words_of = words(name);
    let is_id = [words_of.first(), words_of.last()]
        .into_iter()
        .flatten()
        .any(|w| is(w, IDS));
    if !is_id && !is_list {
        return Vec::new();
    }
    let mut things: Vec<String> = words_of.into_iter().filter(|w| is_content(w)).collect();
    if !is_id {
        things.retain(|w| !is(w, WRAPPERS));
        return things;
    }
    let holder = |part| {
        let words = words(part);
        words
            .into_iter()
            .rfind(|w| is_content(w) && !is(w, WRAPPERS))
    };
    let thing = things.pop().or_else(|| parents.find_map(holder));
    thing.into_iter().collect()
}

fn is_content(word: &str) -> bool {
    !is(word, IDS) && !is(word, LABELS) && !is(word, FILLERS)
}

/// The words of a text that look like names of tools, compacted.
fn names_in(text: &str) -> Vec<String> {
    text.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
        .map(|token| token.trim_matches(|c| c == '_' || c == '-'))
        .filter(|token| {
            let hump = |pair: &[u8]| pair[0].is_ascii_lowercase() && pair[1].is_ascii_uppercase();
            token.contains(['_', '-']) || token.as_bytes().windows(2).any(hump)
        })
        .take(MOST_NAMED)
        .map(text::compact)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_lists_are_sorted_and_in_plain_form() {
        for list in [
            IDS,
            LABELS,
            FIND,
            READ,
            ACT,
            ALSO_NOUNS,
            MAKE,
            BEGIN,
            HANDLES,
            FILLERS,
            PREPOSITIONS,
            ROLES,
            VIEWS,
            VALUES,
            TEXTS,
            WRAPPERS,
            MODES,
        ] {
            assert!(list.windows(2).all(|pair| pair[0] < pair[1]), "{list:?}");
            for word in list.iter().filter(|word| **word != "ids") {
                assert_eq!(plain(word), *word);
            }
        }
        for list in [ALSO_NOUNS, MAKE, BEGIN] {
            assert!(list.iter().all(|word| is(word, ACT)));
        }
    }

    #[test]
    fn words_are_singular_and_written_out() {
        assert_eq!(words("userIDs"), ["user", "ids"]);
        assert_eq!(words("i_am, get_ds"), ["i", "am", "get", "ds"]);
        assert_eq!(words("listPullRequests"), ["list", "pull", "request"]);
        for (short, long) in [
            (
                "app config db dir",
                "application configuration database directory",
            ),
            (
                "docs envs guild hook",
                "document environment server webhook",
            ),
            ("img msg orgs", "image message organization"),
            ("organisation people", "organization person"),
            ("repos statuses uris caches", "repository status uri cache"),
            ("alias aliases", "alias alias"),
            ("assignee members participant", "user user user"),
        ] {
            assert_eq!(words(short).join(" "), long);
        }
        assert!(is_plural("branches") && is_plural("repos"));
        assert!(!is_plural("status") && !is_plural("branch") && !is_plural("alias"));
    }
}
