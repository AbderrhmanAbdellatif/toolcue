use super::{Candidate, Hit, Index, EXTRA_CANDIDATES};

/// How a model should write its searches, for the description of a search tool or of its
/// parameter.
///
/// The model knows that "book a table" is a calendar event, and a search by words does not.
/// So let it write what the tools do, one line for each tool, with other words for the same,
/// and give the text to [`Index::search_all`]. It asks for English words and for some in the
/// language of the user, so that tools in either of them are found.
pub const HOW_TO_SEARCH: &str = "One search for each tool that the task needs, each on its own \
    line: what the tool does in a few English words, then other words for the same. Example: \
    `create calendar event, schedule meeting, add appointment`. If the user writes in another \
    language, add a few words in it. Leave out names, numbers and dates of the task.";

/// How much the score in all searches together counts, against one for the best single search.
const TOGETHER: f32 = 2.0;
/// How many searches are read. More of them are no task but a mistake.
const MOST_SEARCHES: usize = 20;

impl Index {
    /// The best tools for several searches at once, at most `limit` of them.
    ///
    /// For tasks that need more than one tool: each search says what one of them does. The
    /// lines of a search count as searches of their own, so the text that a model wrote as
    /// told in [`HOW_TO_SEARCH`] can be passed as it is.
    ///
    /// It counts how well a tool fits all of them together, and the one that it fits best.
    /// So a step that takes few words still brings its tool, and searches that are only
    /// other words for the same tool do no harm. Scores are shares of the best score,
    /// between 0 and 1.
    ///
    /// ```
    /// use toolcue::{Index, Tool};
    ///
    /// let mut index = Index::new();
    /// index.add(Tool::new("get_forecast").description("Weather of the next days."));
    /// index.add(Tool::new("send_message").description("Write to a person."));
    /// index.add(Tool::new("list_messages").description("Show all messages."));
    ///
    /// let searches = ["weather forecast, temperature", "send message, write an email"];
    /// let mut names: Vec<&str> = index.search_all(&searches, 2).iter().map(|h| h.name).collect();
    /// names.sort();
    /// assert_eq!(names, ["get_forecast", "send_message"]);
    /// ```
    #[must_use]
    pub fn search_all<S: AsRef<str>>(&self, searches: &[S], limit: usize) -> Vec<Hit<'_>> {
        self.search_all_where(searches, limit, |_| true)
    }

    /// Like [`search_all`](Index::search_all), among the tools that `allowed` accepts.
    #[must_use]
    pub fn search_all_where<S, F>(&self, searches: &[S], limit: usize, allowed: F) -> Vec<Hit<'_>>
    where
        S: AsRef<str>,
        F: Fn(&Hit<'_>) -> bool,
    {
        let shares = |search: &str, limit: usize| {
            let mut found = self.find(search, limit, &allowed);
            let best = found.iter().map(|tool| tool.score).fold(0.0, f32::max);
            if best > 0.0 {
                found.iter_mut().for_each(|tool| tool.score /= best);
            }
            found
        };
        let lines = lines(searches);
        let text = lines.join("\n");
        if lines.len() < 2 {
            return self.hits(shares(&text, limit));
        }

        let depth = limit.saturating_add(EXTRA_CANDIDATES);
        let mut found: Vec<Candidate> = lines.iter().flat_map(|l| shares(l, depth)).collect();
        found.sort_unstable_by_key(|tool| tool.slot);
        found.dedup_by(|same, tool| {
            let is_same = same.slot == tool.slot;
            if is_same {
                tool.score = tool.score.max(same.score);
                tool.exact |= same.exact;
            }
            is_same
        });
        let singles = found.len();
        for mut tool in shares(&text, depth) {
            tool.score *= TOGETHER;
            match found[..singles].binary_search_by_key(&tool.slot, |known| known.slot) {
                Ok(at) => found[at].score += tool.score,
                Err(_) => found.push(tool),
            }
        }
        for tool in &mut found {
            tool.score /= TOGETHER + 1.0;
        }
        found.sort_unstable_by(|a, b| self.best_first(a, b));
        found.truncate(limit);
        self.hits(found)
    }
}

/// The searches of a list and their lines, without empty ones and repetitions.
fn lines<S: AsRef<str>>(searches: &[S]) -> Vec<&str> {
    let mut found: Vec<&str> = Vec::new();
    for line in searches.iter().flat_map(|search| search.as_ref().lines()) {
        let line = without_number(line.trim());
        if found.len() < MOST_SEARCHES && !line.is_empty() && !found.contains(&line) {
            found.push(line);
        }
    }
    found
}

/// A line of a list such as "2. send message", without its number.
fn without_number(line: &str) -> &str {
    let rest = line.trim_start_matches(|c: char| c.is_ascii_digit());
    let text = rest.strip_prefix(". ").or_else(|| rest.strip_prefix(") "));
    text.unwrap_or(line)
}
