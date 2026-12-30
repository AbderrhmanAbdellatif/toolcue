# How toolcue ranks tools

The Rust crate holds this ranking and the Python package calls it. The npm package repeats it in TypeScript, with the same 32-bit numbers, so that it runs everywhere without a compiled part. [`same.json`](../tests/same.json) holds the results that both must give.

## Reading text

Every text is split into words, and each word is folded: lower case, no accents, one form for the variants of an Arabic letter, digits as 0 to 9.

Names split at `_`, `-`, humps (`createEvent`) and between letters and digits (`sha256`). The whole name is kept too, so `getweather` still meets `get_weather`. Other marks, such as `.`, `/` or the `__` of `mcp__server__tool`, separate one name from the next.

English endings are cut, so "creating", "creates" and "creation" become the same word. Words such as "the" and "please", and single letters and digits, are dropped from descriptions and requests, unless a request has no other words. They stay in names. A word that lost a mark is no English word: "iş" is a job in Turkish and "thẻ" a card in Vietnamese, and both count.

Arabic words lose their article, "and", and common endings by the light10 rules of Larkey, Ballesteros and Connell, so "الفنادق" and "فنادق" become the same word. The eight most common particles are dropped like "the".

Chinese, Japanese, Thai, Lao, Khmer and Burmese text has no spaces to split at, and Korean words carry their particles, so all seven are indexed as pairs of neighboring characters. In Thai, Lao, Khmer and Burmese, a vowel or tone mark above or below a letter is a character of its own.

Unicode can write a letter and its mark as one character or as two, and both look the same. Here they are the same: "が" is also "か" with its sound mark, and "날" the three letters that it is made of. The letters of Vietnamese, modern Greek and the larger languages with Cyrillic letters lose their marks either way, like those of French. Rare letters, such as those of ancient Greek, keep them.

## Scoring

A tool has six fields, each with a weight and a length effect:

| Field | Weight | Length effect |
|---|---:|---:|
| Name and title | 1.5 | 0.5 |
| Server | 1.0 | 0.5 |
| Description | 1.0 | 0.75 |
| Parameter names | 0.5 | 0.5 |
| Parameter descriptions | 0.5 | 0.75 |
| Parameter values (`enum`, `const`) | 1.0 | 0.5 |

The score is BM25F. For each word of the request, the field counts are first joined into one number,

```text
f = Σ weight × count / (1 − effect + effect × field length / average field length)
```

and then turned into the gain of that word:

```text
gain = ln(1 + (N − n + 0.5) / (n + 0.5)) × 2.6 × f / (1.6 + f)
```

`N` is the number of tools and `n` the number of tools with the word.

Two additions:

- **Pairs.** Two neighboring words that are also neighbors in a tool ("pull request") count as one more word, at 0.4 of its gain.
- **Longer and shorter forms.** A word that no tool has stands for the indexed words that begin with it, or that it begins with ("repo" and "repository"). The gain is multiplied by 0.6 and by the ratio of the two lengths. In a search with a filter, a word that only hidden tools have counts as one that no tool has.

An Arabic word that no tool has also stands for the words with the same letters. A request says "احسب" (calculate) and a description "حساب" (calculation): without the long vowels "ا" and "ي", and without one leading and one trailing letter that only marks the form, both are "حسب". The gain is multiplied by 0.6.

## Exact names

If the request is a tool name, or contains one that is made of several words, that tool comes first. The style does not matter: `create_event`, `createEvent`, `calendar.create_event` and `mcp__calendar__create_event` are the same. A name of one word, such as `search`, counts only when it is the whole request.

## Covering the whole request

Results are chosen one at a time. A word that an earlier result already covers counts 30% less for the next one. Ten tools that all read the weather then stop hiding the one that sends the email.

This is the reason that `Hit::score` depends on the results before it.

## Several searches at once

`search_all` is for the lines that a model writes when it is told [how to search](../README.md#tell-the-model-how-to-search). It runs one search with all lines together and one with each line. The scores of each search are divided by its best one, which gives shares, and then joined:

```text
score = (2 × share in the search with all lines + best share in the search of one line) / 3
```

The first part holds back tools that repeat what others cover. The second keeps the tool of a step that takes few words. Exact names come first. A line that is there twice counts once, the numbers of a list are left out, and 20 lines are read.

The rule was chosen on 285 requests of the four tuning sets, for which a model had written the searches. Some models may give each phrase a line of its own, so the table has that too:

| Version | A line for each tool: nDCG@10 | All in 5 | A line for each phrase: nDCG@10 | All in 5 |
|---|---:|---:|---:|---:|
| **As shipped** | 82.7 | 80.6 | 81.5 | 80.3 |
| All lines as one search | 81.9 | 79.1 | 81.9 | 79.1 |
| Only the best share in a line | 82.6 | 80.2 | 78.2 | 74.3 |
| Each line alone, and the results take turns | 81.9 | 76.9 | 78.0 | 73.7 |
| Reciprocal ranks, as for Pydantic AI until 0.4 | 81.7 | 79.0 | 80.1 | 77.9 |
| The best tool of each line first, then as shipped | 83.0 | 80.6 | 80.8 | 79.3 |

These requests were made for their tools and share words with them, so they gain little from a model: as they are, they reach 80.3 and 76.5. What real ones gain is in [BENCHMARK.md](BENCHMARK.md#searches-that-a-model-wrote).

**A tool that is the best for several lines** is left out when the scores are divided. Otherwise a tool that has the words of all lines makes the shares of all others small in the lines that it fits best, and pushes the tools of these lines out of the results. So it takes one place and no more. Its own score can be above that of all others together, so the scores are divided once more to end at 1. For requests without such a tool this changes nothing: on seven sets with searches of a model, every needed tool was among the first five for the same requests as before. What it does against a tool that wants to be found is in [BENCHMARK.md](BENCHMARK.md#a-tool-that-wants-to-be-found). It has a price if a model writes several lines for one tool and one for another: the second best for the first line can then come before the best for the other. In 2,400 tasks that were put together from the tuning sets, three found more of their tools and five fewer.

## What a tool needs, and what gives it

`suppliers` looks at the tools that were found, finds out what a call of them needs, and proposes tools of the same server that give it. It reads names and schemas only, once for each tool, when suppliers on its server are asked for the first time.

**Reading a name.** A name is a verb and the things it speaks of: `list_pull_request_comments` lists many "pull request comment", and the last word is what it is about. About 150 known verbs say whether a tool finds, reads or does something else. A name without a verb, such as `current_organization`, is read with the first word of its description. Words count in the singular, "repo" is "repository", and a "member" is a "user". Endings that do not change the subject are left out: `get_order_details` is about an order, and `search_files_tool` about files. A first word that several names of a server share before their verb, such as `jira_`, is taken as the name of a server within the server.

**What a call needs.** The parameters that are marked as required and are no choice between fixed values:

- an id: `channel_id`, `issueKeyId`, `sha`. A bare `id` belongs to the thing in the name of the tool, or to the one that the description of the parameter mentions,
- the name or number of a thing: `issue_number`, `table_name`,
- a thing itself: `branch`.

Words such as `text`, `limit` or `title` are what a person says, and need no tool. A tool that creates a thing does not need the thing. Where a tool marks nothing as required, its ids count, unless it is a search or a list itself.

**What gives it.** The first of these that exists on the server:

1. A tool that the description of the parameter names: "Call `resolve_link` first."
2. A tool that lists or finds the thing.
3. A tool whose result holds the id, if its schema says so (`outputSchema` in MCP).
4. A tool that gets one such thing, such as `get_customer(email)` for a `customer_id`.
5. The search of the whole server, if it has one.
6. A tool that begins the thing: `login` for a `session_id`, `run_query` for a `query_id`.

Names and numbers come from 1 and 2 only. A tool that needs the same id itself is no help, and neither is one whose verb is known to change something, such as `create_issue`. Nor is `list_discussion_comments(discussion_id)` for the comment of `update_issue_comment`, since both names say whose comments they mean.

**Which one, if there are several.** The closest name: one point for each word that it shares with the tool that asks or with the parameter, one less for each other word, two more if it is about the thing itself, and one more each for a parameter that takes a text and for giving many. The same prefix adds one, and another prefix takes one away. Without a server, tools with different prefixes never supply each other.

**The chain.** The tool that gives an id may need one too, so the same is done once more for the suppliers. What most of the tools need comes first. An id counts double, and the first step double. If any tool that could give something is already among the results, nothing is proposed for it.

**Limits.** A server with odd definitions must not take the time of others. So 40 words of a name are read, 100 parameters of a tool and 1,000 parts of a result, and one call looks at 100,000 tools at most. That takes about 0.1 seconds in Rust and 0.4 in JavaScript. Among more than 20,000 real tools, the most were 34 words, 64 parameters and 272 parts, and no call looked at more than 2,407 tools.

What each part adds, on the labeled servers of [BENCHMARK.md](BENCHMARK.md#suppliers) and on its requests. "Right" is the share of proposals and "found" the share of what is needed. The last two columns are means of ten datasets, for 5 results and up to 3 suppliers:

| Version | Servers: right | Servers: found | Requests with every tool | Tools shown |
|---|---:|---:|---:|---:|
| **As shipped** | 96.8 | 90.9 | 45.9 | 6.4 |
| One step back instead of two | 96.8 | 90.9 | 43.9 | 6.3 |
| Only tools that list or find (1 and 2) | 97.4 | 85.5 | 42.7 | 5.8 |
| Without the schemas of results | 97.0 | 90.5 | 42.7 | 6.0 |
| Without tools that get one thing | 96.6 | 87.1 | 45.9 | 6.3 |
| Without the search of the server | 97.1 | 89.9 | 45.9 | 6.3 |
| Comments of a discussion for those of an issue | 96.4 | 90.6 | 45.9 | 6.4 |
| Without tool names in descriptions | 96.5 | 90.2 | 45.2 | 6.3 |
| Tools that create a thing ask for it too | 95.6 | 90.0 | 45.7 | 6.4 |
| Only parameters marked as required | 96.9 | 89.4 | 44.0 | 6.3 |
| Without "repo" for "repository", "member" for "user" and the like | 95.7 | 85.1 | 45.9 | 6.4 |
| Verbs from names only | 96.6 | 87.2 | 45.9 | 6.4 |
| The first by name instead of the closest | 91.2 | 85.7 | 43.7 | 6.4 |

These are the servers and requests that the rules were written with, about 70 servers in all. On servers that they had not seen, 92% were right and 78% found.

Tried and left out, because it changed nothing or made it worse: ranking the suppliers by the request, proposing tools whose description mentions the thing, a penalty for suppliers that need an id themselves, proposing the same supplier again for another need, skipping parameters that take an object, and finer weights for the closest name.

## What it learns

`learn` keeps the words of a request for the tool that answered it: those that count in a search, without their endings, and without numbers, which belong to one request alone. A new request is compared with each of the earlier ones. Every word has a weight, the rarer the more,

```text
w = ln(1 + (N + 0.5) / (n + 0.5))
```

where `N` is the number of tools and `n` the number of tools that answered a request with this word. The likeness of two requests is the cosine of these weights, squared, so that a request with half of the words counts for a quarter:

```text
likeness = (Σ w² of the shared words)² / (Σ w² of the one × Σ w² of the other)
```

A tool adds up the likeness of its requests, `S`, and gets this score for them:

```text
learned = S / (S + 2) × the score of a definition that says every word of the request
```

One equal request gives a third of the highest score that a definition can have, two give a half, and it never gets above it. Hearing the same request again counts only when the new one has the same words too. So a tool that was right many times comes before one that was called by mistake, but a routine job does not pull everything that is a little like it.

The tool then has two scores, from its definition and from its requests. It gets the higher one, and a tenth of the lower one. A definition that fits well thus needs no lessons, and learning about one tool does not push others far down. The tenth decides between tools that answered the same requests.

What a tool gains is divided among the shared words by weight, and covered words count less here too. Requests stay when their tool is removed, because a server that connects again brings it back, but they count only while it is there. For each tool, the 50 different requests that were learned last are kept, and 20,000 in all.

## What past sessions teach

This is not a part of the library. `npx toolcue learn` reads the sessions that agents keep as files, and `toolcue wrap` puts the words into descriptions, so that the agent's own search finds the tool ([how to use it](WRAP.md#learn-from-your-past-sessions)).

**What a text of the agent meant.** The files say what the agent searched for, which tools it got, what it said and what it called. The idea is that of [query chains](https://arxiv.org/abs/cs/0605035) in web search, where the result that somebody opens at last says what all queries before it were for. Here, the call takes the place of the click.

- A search meant each tool that it showed and that the agent called later. If several searches showed the tool, it is the last one.
- The search before it meant this tool too, if it did not show it, if nothing was called in between, and if the two share at least 40% of their words. Then the agent asked the same again in other words.
- The last sentence before a call meant the tool of that call. If the agent calls several tools before the next answer, it meant none of them. For the scripts of Codex and Pi, the calls are read from the script.

**What is kept.** The first 12 words of a search and the first six of a sentence, if they are on the [list of general words](../js/data/words.txt) or in the names of the server's tools. Words such as "the" do not count, and in a sentence neither do those with which agents speak about their own work, such as "now" or "try". The list has 3,215 words: common words of English, of offices, shops, science and software, and those that two or more of the 88 [known servers](../python/toolcue/searches) or their searches use. Names are not on it, nor the words for illnesses, faiths and crimes. Words of office and shop tools are on it, such as "payroll" and "overdue". Some names look like a word of the list, such as "Mark" or "Carter". So a word with a capital letter in the middle of a sentence is left out, unless the server's tools have it or all words have one, and words that end in "er" or "or" have to be on the list as they are, not only as a form of another word. A phrase counts once for each session, and the last 50 of a tool stay.

**What goes into a description.** At most three phrases. A word that the name, the title and the description of the tool lack is worth

```text
w = sessions with the word for this tool × ln(1 + T / t)
```

where `T` is the number of tools with phrases and `t` the number of those that have the word. The first phrase is the one with the highest sum, divided by 1 + 0.05 × its number of words. Its words are worth nothing for the next one, and a phrase without any worth is not taken.

What each part brings, in the test of [WRAP.md](WRAP.md#learn-from-your-past-sessions): points of 100 that the 18 searches gain, with 95% intervals.

| Version | The same agent | Claude Sonnet 5.6 | Claude Haiku 5.5 |
|---|---:|---:|---:|
| **As shipped** | 3.9 (1.3 to 6.5) | 2.9 (1.6 to 4.1) | 4.2 (2.2 to 6.4) |
| Only from searches | 3.3 (0.9 to 5.8) | 2.7 (1.4 to 4.3) | 3.6 (1.7 to 5.5) |
| Only from what the agent said | 1.8 (0.1 to 3.6) | 2.2 (1.2 to 3.4) | 3.3 (1.6 to 5.2) |
| From 10 sessions, not from about 84 | 1.4 (-0.4 to 3.4) | 2.2 (1.3 to 3.3) | 2.7 (1.0 to 4.5) |
| From 25 sessions | 2.0 (-0.4 to 4.7) | 2.4 (1.3 to 3.7) | 3.5 (1.7 to 5.5) |
| From 50 sessions | 3.5 (1.0 to 6.2) | 3.3 (1.9 to 4.7) | 3.5 (1.4 to 5.7) |
| With what the agent got | 5.0 (1.8 to 8.2) | 3.9 (2.1 to 5.8) | 4.6 (2.4 to 7.2) |

In this test, each of the 18 learns from what it would have shown itself for the searches of the past. "What the agent got" are the results of the embedding model that the agent really had, which found more of the right tools. The settings above, such as the 40% and the three phrases, were chosen with the same 93 sessions. The others that were tried gave much the same, but the gain on sessions of somebody else can be a little smaller.

Tried and left out, with an earlier version of the rules above, so these numbers are only good for the comparison:

- **Words for tools without any history**, predicted from the 6,772 searches for the 1,212 known tools: a tool that deletes gets "remove", and so on. For servers that had no part in it, this gained 7 points for searches of the model that wrote those 6,772, but only 0.4 to 1.9 for searches of the others.
- **All searches that came before a call**, not only those that ask the same. They were right less often, and brought nothing.
- **Five phrases, longer ones, or other ways to divide by the length.** It is the same within half a point. Shorter phrases, of eight and four words, lose a point for the same agent.
- **The new words alone, without the phrase around them.** That gains two points less for the same agent.

And if the phrases are given to other tools of the same past by chance, the 18 searches find five to nine points less than without them. So it is the right words that help, not more text.

What an agent says before it repeats a call that has just failed is about the error, not about what the tool is for, so it teaches no words. The sessions above do not say which calls failed, so this has no part in the numbers.

## What failed calls teach

This is no part of the library either. `npx toolcue learn` compares the calls that failed with those that worked, and `toolcue wrap` says in the description what helps ([how to use it](WRAP.md#calls-that-keep-failing)).

**Which calls count.** All calls of MCP tools in the files of the last 90 days that have an end. A call failed if the file says so. Some servers send an error as if it were a result, so it also failed if the answer begins with a word such as "Error", or with JSON that has a status of 400 or more or says that it is an error. An answer of more than a million characters is not read, and its call counts as one that worked, because no error is so long. Errors that are not about the arguments do not count: the user or a hook said no, a permission is missing, the server cannot be reached, it took too long, there were too many requests, or the answer was too long for the agent.

**The form of a call.** This is what is compared. It has the names of the arguments, up to three deep, and what kind of value each one has, such as `files[].path: text`. Servers tell some texts apart, so a text can also be a full path, a URL, a date, a time, a number, empty, or a word in capital or in small letters. Two arguments that were given together are a form too, such as `head + tail`. Names that are not made of [general words](../js/data/words.txt) are left out, because they may be those of projects and people. So are names of more than five words, because they may be a sentence.

**What is a mistake.** A form that never worked, and with which calls failed in two or more sessions, if one of these is true:

- In two of the sessions, the error names the argument. If an error names some of the forms of its call, it is about these, and the others are not suspected.
- It is hardly chance. If a share `p` of all calls of the tool fails, then `n` calls that happen to have the same form all fail with `pⁿ`, and this has to be 5% at most.

A name that all of three or more working calls have and the failed one lacks counts only if the error names it, and so do two arguments that were given together. If several forms can be the reason, it is the one of the most sessions, then of the most calls, then the simplest. The calls that it explains are put aside, and the rest is looked at again.

**What helps.** The repair of a failed call is one of the next 20 calls of the same tool in the same session that worked: the one that shares the most values with it. If values moved the same way two or more times, this is the hint, such as from `type.paragraph` to `paragraph`. Values of less than eight characters do not count, because many calls have a `true` or a `text`. All this happens while a session is read, and no value is kept. If nothing moved, the hint names the kind that four of five working calls have there, such as "give `labels` as a list, not as text". Otherwise it only says that this has always failed.

Agents also search in the text of a hint, and this does no harm. With examples and the hint, the 18 searches of [`toolcue check`](CHECK.md) show the tools of Notion's server for 55.6% of the searches instead of 54.9%, and those of the Filesystem server for 54% as before.

What each rule brings, in the test of [WRAP.md](WRAP.md#calls-that-keep-failing). The last column says how many mistakes the seven models learn from all of their runs, in sum, and how many if it is drawn by lot which calls of a tool failed:

| Version | Known, of 1,023: its own runs | The runs of the other five | Of 124 in LiveMCPBench | Worked, but have the form of a mistake | Learned, and by lot |
|---|---:|---:|---:|---:|---:|
| **As shipped** | 223 | 238 | 25 | 2, 7 and 0 | 32, 5.0 |
| One session is enough | 258 | 243 | 25 | 42, 15 and 0 | 83, 31.7 |
| Three sessions | 208 | 234 | 24 | 2, 1 and 0 | 23, 2.1 |
| Only if the error names it | 223 | 238 | 25 | 2, 7 and 0 | 30, 4.8 |
| Without the texts of the errors | 202 | 226 | 11 | 2, 0 and 0 | 20, 0.5 |
| Without the limit of 5% | 229 | 238 | 34 | 2, 7 and 0 | 35, 8.3 |
| Only the arguments, not what is in them | 215 | 231 | 0 | 0, 1 and 0 | 24, 0.5 |
| Also names that are not general words | 223 | 238 | 25 | 2, 7 and 0 | 32, 5.0 |

So the errors alone would do in this test. But without their texts it is still 202, and so it also works for a server whose errors say nothing. These settings were chosen with the same runs, so with other servers it can be a little less.

**Tried and left out: calls that fail only together.** `create_directory` of the Filesystem server failed for 141 of 442 calls that the agent made at once with others, and for none of 29 that it made alone. Repeated later, each of the 141 worked. The hint would be to make one call at a time, but this costs more turns than it saves, and version 2.6.0 of the server no longer has the problem.

**Others let a language model write such lines.** [ToolObserver](https://arxiv.org/abs/2602.15197) refines the documentation of tools with what their calls return, and [AT-AT](https://arxiv.org/abs/2610.34679) changes descriptions, and the code of tools where it may, with the traces of agents. A model can find more than these rules. It also needs a key, reads the sessions, and can put something wrong into a description, or something that a web page made it write.

## Same tools, same answer

Results depend on the set of tools and never on the order in which they were added, replaced or removed. Equal scores are ordered by name, then by server. This matters because tool definitions are part of the prompt, and a prompt that changes loses its cache.

The same holds for what was learned. Likenesses are added up as whole numbers, because sums of fractions depend on their order in the last digit. The order only decides which requests are the last 50 of a tool.

## Where the time goes

An index has a list for each word and for each pair of words: the tools that have it, and how often in which field. A search looks only at the lists of its own words, and most tools are on none of them. Three things keep the rest small:

- **Shares are kept.** `f / (1.6 + f)` of the formula above depends on the average length of all fields, so a new tool changes it for every other one. It is worked out when a word is searched for the first time, and kept until a tool is added, replaced or removed. The words of tool searches repeat: "create", "file", "list".
- **Most tools are looked at once.** While results are chosen, words get covered, so the score of a tool can only fall. A tool that was behind the next result before the first choice is behind it now, and need not be worked out again.
- **A server goes in one step.** To take out all tools of a server, each list of a word is read once, and not once for each tool.
- **What suppliers need is read late.** What a tool gives and what it needs is read for a whole server, when suppliers for one of its tools are asked for the first time.

None of this may change a result. The [tests](../tests/consistency.rs) compare an index that was searched between its changes with a new one, and the choice with one that takes no shortcut.

## What each part adds

Means over the four tuning and the nine test datasets of [BENCHMARK.md](BENCHMARK.md). "All in 5" is the share of requests with every needed tool in the first 5 results. The switches existed in a development version that gives the same results as the crate.

Decisions were made with the tuning columns alone. The test columns were filled in afterwards.

| Version | Tuning: nDCG@10 | Tuning: all in 5 | Test: nDCG@10 | Test: all in 5 |
|---|---:|---:|---:|---:|
| **As shipped** | 80.1 | 80.0 | 57.1 | 47.4 |
| No overlap penalty | 79.7 | 78.2 | 56.6 | 46.1 |
| No pairs | 79.6 | 78.2 | 56.1 | 45.8 |
| No longer and shorter forms | 79.8 | 79.8 | 57.0 | 47.1 |
| No whole names | 80.0 | 80.0 | 56.9 | 47.3 |
| Words such as "the" kept | 78.0 | 77.8 | 52.7 | 42.7 |
| English endings kept | 79.0 | 79.3 | 56.1 | 46.1 |
| The same weight and length effect for every field | 79.6 | 79.1 | 56.0 | 45.7 |
| Parameters left out | 77.3 | 75.0 | 55.0 | 44.6 |
| Only name, title and server | 60.9 | 56.4 | 46.5 | 33.7 |

Whole names hardly matter for questions. They are there for lookups: without them `getweather` does not find `get_weather`.

The Arabic rules, on 195 Arabic requests for 36 tools ([arabic.json](../benchmark/arabic.json)). They were written with the first 146 at hand, and the other 49 were scored once at the end:

| Version | 146 requests: nDCG@10 | All in 5 | 49 requests: nDCG@10 | All in 5 |
|---|---:|---:|---:|---:|
| Version 0.1, only the variants of letters joined | 59.8 | 61.0 | 52.0 | 53.1 |
| Articles, endings and particles | 76.1 | 78.1 | 74.9 | 77.6 |
| **As shipped**, also words with the same letters | 87.4 | 90.4 | 80.1 | 83.7 |

## What was tried and left out

| Version | Tuning: nDCG@10 | Tuning: all in 5 | Test: nDCG@10 | Test: all in 5 |
|---|---:|---:|---:|---:|
| **As shipped** | 80.1 | 80.0 | 57.1 | 47.4 |
| Porter2 stemmer instead of the short list of endings | 80.1 | 80.0 | 57.6 | 48.0 |
| Typo tolerance for unknown words | 80.1 | 80.0 | 57.1 | 47.5 |
| 21 groups of synonyms ("get", "fetch", "retrieve") | 80.2 | 79.9 | 57.4 | 47.4 |
| Extra score for matching more of the words | 79.8 | 79.3 | 56.5 | 46.7 |
| Extra score when the request holds the whole name | 80.2 | 79.9 | 57.7 | 47.5 |
| Second search with words of the first results | 79.9 | 79.3 | 56.9 | 47.6 |
| Words that the request repeats count more | 80.0 | 79.8 | 57.2 | 47.7 |

None of these raised the tuning data by more than 0.2 points. The test data would have been kinder to Porter2 and to the whole-name score. Choosing them for that reason would turn the test data into tuning data.

**Other ways to learn.** What the first half of the requests adds for the second half, in points of "all in 5", as means of the five tuning sets and of 1,500 requests from the training part of ITC. "New tools" are the requests that need only tools which no earlier request needed:

| Version | The whole half: all | New tools | A fifth of it: all | New tools |
|---|---:|---:|---:|---:|
| **As shipped** | +6.2 | -2.8 | +2.3 | -0.3 |
| The requests are added to the descriptions | +6.1 | -6.9 | +2.5 | -1.8 |
| Both scores are added up | +6.3 | -5.2 | +2.4 | -1.8 |
| Only the higher score | +5.8 | -1.8 | +2.1 | -0.2 |
| Three tenths of the lower score instead of one | +6.4 | -3.5 | +2.5 | -0.7 |
| `S / (S + 1)` instead of `S / (S + 2)` | +5.9 | -5.9 | +2.4 | -1.2 |
| `S / (S + 4)` | +5.3 | -1.0 | +1.5 | -0.1 |
| Only the request most alike counts | +5.1 | -1.1 | +2.0 | -0.2 |
| Tools with few requests get a lead | +6.1 | -0.8 | +1.8 | +0.1 |

Adding the requests to the descriptions needs no code at all, and finds as much. It costs new tools more than twice as much, and an agent that has just connected a new server needs these. Where nearly every request needs a tool that was used before, it is the better way: on the test part of ITC it finds 76.3%, and `learn` 73.4%. The lead for tools with few requests looks best in the first two columns. But then teaching a tool makes it worse for all requests that it already answered well, which nobody would expect.

**A place for the best definition.** Once other tools have learned a lot, one that learned little can fall out of the results although its definition fits best, most of all [where a request mixes two languages](BENCHMARK.md#hindi-in-latin-letters-mixed-with-english). So the tool that would come first without lessons got the last place, if it was not among the results. How often every needed tool is in the first 5:

| Version | Hinglish: all requests | For tools with 1 to 4 lessons | For tools without lessons | MetaTool, two tools | ITC |
|---|---:|---:|---:|---:|---:|
| **As shipped** | 87.3 | 40.0 | 42.6 | 82.0 | 73.4 |
| The best definition gets the last place | 87.1 | 47.5 | 47.3 | 81.2 | 73.6 |
| Only if it scores at least half as much as the tool that has to go | 87.1 | 45.3 | 46.9 | 81.4 | 73.7 |
| Nobody learns "hai", "ko", "ka", "ki", "ke" and "se" | 86.8 | 52.3 | 50.6 | 82.0 | 73.3 |

This moves hits from busy tools to rare ones, and finds no more in total. Where a request needs two tools, the best definition is mostly none of them, and takes the place of one that is needed: over ten draws of MetaTool, 25 requests lost a tool by it and 5 gained one. The other sets of [the table on learning](BENCHMARK.md#learning) stay as they are. With two results instead of five it cost up to 2.6 points on the tuning data, and for three searches at once at least 1.3 on one of the sets.

**Scripts without spaces.** How often the right tool is in the first 5, for the part `dev` of [the requests in 52 languages](BENCHMARK.md#the-same-requests-in-52-languages):

| Thai, Khmer and Burmese text is cut into | Thai | Khmer | Burmese | Mean |
|---|---:|---:|---:|---:|
| **Pairs of characters, as shipped.** Each mark is one | 68.1 | 62.0 | 69.9 | 66.7 |
| The same without tone marks | 66.6 | 60.6 | 70.8 | 66.0 |
| Pairs of letters with their marks | 69.5 | 60.8 | 68.7 | 66.3 |
| The same without tone marks | 67.8 | 60.7 | 69.0 | 65.8 |
| Pairs of letters, without any marks | 66.0 | 55.9 | 60.7 | 60.9 |
| What stands between two spaces, as in 0.12.0 | 51.5 | 51.6 | 59.8 | 54.3 |

Pairs and triples together did worse than pairs alone for Khmer, 58.6 instead of 60.8.

**A small embedding model.** WordLlama (256 dimensions, 16 MB) was joined with the word ranking by reciprocal rank, equal weights, 100 results from each. On the test datasets the mean nDCG@10 went from 57.1 to 56.7 and "all in 5" from 47.4% to 44.5%. It helped on five of the nine sets, most where descriptions are short and vague (MetaTool), and hurt most where requests need several tools (Seal-Tools, ToolBench). That is not enough to ask every user for a 16 MB file.

**Word vectors.** 400,000 English words with 100 numbers each (GloVe) were trained further on 109,000 pairs of a request and its tool, and joined with the word ranking. On tuning tools that the training had not seen, nDCG@10 rose by 0.7 points, on the test datasets from 57.1 to 58.0 at best, and on OTS-MCP-1k not at all. The model that writes the search does this better.

**Uses of a tool, written by a model.** For the ToolRet sets there are texts by GPT-4o mini that say what each tool can be used for. Added to the descriptions, they raise nDCG@10 on each of the five sets, by 1.0 on API-Bank to 5.6 points on Gorilla. This needs nothing from `toolcue`: whoever writes such a line into a description has the gain.

**The request of the user as one more search.** On the tuning sets, this adds 3 points of nDCG@10, because their requests were made for the tools. On the two sets with real MCP tools, it takes some away: from 84.4 to 81.4 on OTS-MCP-1k, and from 64.8 to 63.9 on LiveMCPBench.

**Learning only the line that fits.** When a search has several lines, `learn` could keep only the one that is closest to the tool. On the 94 tasks of LiveMCPBench, learning from one half gave the other half the same with and without that.

**A confidence value.** We looked for a score below which no tool fits, by removing the needed tools from the index. The score told the two cases apart better than chance on every set, but no threshold held across sets, so there is no such value. A second try had seven signals: the score, its share of the highest possible one, how many of the words and of the rare words the first tool has, how far it is ahead, what five tools have together, and which words no tool has. The area under the curve was between 0.52 and 0.88, by signal and set. A limit chosen to doubt a tenth of the good searches of the tuning sets doubted between 0 and 92% of those of the test sets, also with all seven in one model.

**An index of only the allowed tools.** A filter lets hidden tools change how much a word counts. Counting only the tools that the user may use would hide them entirely, but it finds no more, and on some sets less: [85.3% with the filter and 84.9% with an index of their own](BENCHMARK.md#tools-that-a-user-may-not-use). A small catalog says less about how rare a word is. So there is no such option, and the [security architecture](SECURITY_ARCHITECTURE.md#with-the-library) says when to make an index for each user.

**A limit for what a tool with all the words can do.** In [several searches at once](#several-searches-at-once), such a tool is left out when scores become shares. We also tried to let the others gain at most double by that, so that a second best tool rises less. Without such a tool it changed nothing on the tuning sets, and with one it helped less, so it was left out.

**Leaving out weak results.** The last results of a search often score far below the first, and each one costs the model tokens. Without those below 30% of the best score, "all in 5" on the test datasets falls from 47.4% to 46.3%, and a search returns 4.5 tools instead of 4.9. At half of the best score it is 39.7% and 3.5 tools. Too many needed tools are among the weak ones, so only the limit decides.
