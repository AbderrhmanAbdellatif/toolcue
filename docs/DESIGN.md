# How toolcue ranks tools

The Rust crate holds this ranking and the Python package calls it. The npm package repeats it in TypeScript, with the same 32-bit numbers, so that it runs everywhere without a compiled part. [`same.json`](../tests/same.json) holds the results that both must give.

## Reading text

Every text is split into words, and each word is folded: lower case, no accents, one form for the variants of an Arabic letter, digits as 0 to 9.

Names split at `_`, `-`, humps (`createEvent`) and between letters and digits (`sha256`). The whole name is kept too, so `getweather` still meets `get_weather`. Other marks, such as `.`, `/` or the `__` of `mcp__server__tool`, separate one name from the next.

English endings are cut, so "creating", "creates" and "creation" become the same word. Words such as "the" and "please", and single letters and digits, are dropped from descriptions and requests, unless a request has no other words. They stay in names.

Arabic words lose their article, "and", and common endings by the light10 rules of Larkey, Ballesteros and Connell, so "الفنادق" and "فنادق" become the same word. The eight most common particles are dropped like "the".

Chinese and Japanese text has no spaces to split at, and Korean words carry their particles, so all three are indexed as pairs of neighboring characters.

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
- **Longer and shorter forms.** A word that no tool has stands for the indexed words that begin with it, or that it begins with ("repo" and "repository"). The gain is multiplied by 0.6 and by the ratio of the two lengths.

An Arabic word that no tool has also stands for the words with the same letters. A request says "احسب" (calculate) and a description "حساب" (calculation): without the long vowels "ا" and "ي", and without one leading and one trailing letter that only marks the form, both are "حسب". The gain is multiplied by 0.6.

## Exact names

If the request is a tool name, or contains one that is made of several words, that tool comes first. The style does not matter: `create_event`, `createEvent`, `calendar.create_event` and `mcp__calendar__create_event` are the same. A name of one word, such as `search`, counts only when it is the whole request.

## Covering the whole request

Results are chosen one at a time. A word that an earlier result already covers counts 30% less for the next one. Ten tools that all read the weather then stop hiding the one that sends the email.

This is the reason that `Hit::score` depends on the results before it.

## Same tools, same answer

Results depend on the set of tools and never on the order in which they were added, replaced or removed. Equal scores are ordered by name, then by server. This matters because tool definitions are part of the prompt, and a prompt that changes loses its cache.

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

**A small embedding model.** WordLlama (256 dimensions, 16 MB) was joined with the word ranking by reciprocal rank, equal weights, 100 results from each. On the test datasets the mean nDCG@10 went from 57.1 to 56.7 and "all in 5" from 47.4% to 44.5%. It helped on five of the nine sets, most where descriptions are short and vague (MetaTool), and hurt most where requests need several tools (Seal-Tools, ToolBench). That is not enough to ask every user for a 16 MB file.

**A confidence value.** We looked for a score below which no tool fits, by removing the needed tools from the index. The score told the two cases apart better than chance on every set, but no threshold held across sets, so there is no such value.

**Leaving out weak results.** The last results of a search often score far below the first, and each one costs the model tokens. Without those below 30% of the best score, "all in 5" on the test datasets falls from 47.4% to 46.3%, and a search returns 4.5 tools instead of 4.9. At half of the best score it is 39.7% and 3.5 tools. Too many needed tools are among the weak ones, so only the limit decides.
