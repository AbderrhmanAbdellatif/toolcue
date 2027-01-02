# What one lookup finds

An agent with hundreds of tools gives its model a search tool instead of every definition. Many open agents and frameworks bring such a search, and nearly all of them match words. This page measures the searches of 19 projects with the same tools and the same queries.

It is for people who build or choose a tool search, and for the question of whether groups of tools should stand beside it. `toolcue` is one of the 19, and this is its repository. The data, the queries and the code are public, so [check the numbers](#repeat-it).

The numbers here are of December 2026. The first table now has [a repository of its own](https://github.com/AbderrhmanAbdellatif/tool-search-benchmark), with newer versions, one more project, and one command that measures a search again. Where the version is the same, the means there are within a point of those here.

- **The query decides more than the search.** With the request of a user, the middle one of the 19 other searches brings every needed tool for 39% of the requests among 1,000 tools. With the words of a strong model, it is 75%. A [small one](#who-writes-the-query) can write worse than the user.
- **A textbook BM25 is a good start.** It finds more than eight of the twelve other searches that use BM25, as long as it splits names into words, weighs rare words more and has no threshold. Getting one of these wrong [costs 4 to 40 points](#what-matters-in-a-word-search).
- **With the words of a model, the better word searches are level with small embedding models.** Meaning finds more where one tool is enough, words where a task needs several, and [both together](#words-or-meaning) most.
- **One lookup is not enough for a workflow.** Where a task needs several tools, the best word search brings all of them for 31% to 49% of the tasks, depending on the model.
- **Time matters for servers only.** Among 1,000 tools, [a search takes](#how-long-it-takes) between 0.01 and 70 milliseconds, and the model takes seconds.

![For each search, how many tasks get every needed tool with the request of the user and with the words of a model](tool-searches.svg)

## What was measured

**Tools and tasks.** Two public sets with the tools of MCP servers, and one with web APIs:

| Set | Tools | Tasks | Tools per task |
|---|---:|---:|---:|
| [OTS-MCP-1k](https://github.com/ai3inc/opentoolsearch) | 1,000 | 200 | 1.5 |
| [LiveMCPBench](https://github.com/icip-cas/LiveMCPBench) | 525 of 69 servers | 94 | 2.7 |
| [ITC](https://github.com/QingChengLineOne/International-Tool-Calling-ITC-dataset), requests in another script than the tool | 3,757 | 103 | 1.0 |

**Queries.** Each search gets the same texts:

1. The request of the user as it is.
2. What a model searched for. Claude Opus 5.6, Claude Sonnet 5.6 and Claude Haiku 5.5 wrote a line for each tool that they expected to need, with other words for the same. They saw the request, and not the tools. The tables have the mean of the three.
3. What an agent searched for. LiveMCPBench has published every step of an agent with Claude Sonnet 4: 277 searches in 93 tasks, with an embedding model behind them.

**Searches.** As they are shipped in December 2026, by their own code where it can be called. The rules of Codex, rig, zeroclaw and Qwen Code are repeated from their source. [BENCHMARK.md](BENCHMARK.md#what-is-compared) has the versions and how each one ranks. Three small embedding models stand beside them, which search all tools by meaning. For all but `toolcue`, each line of a query is a search of its own and the results take turns, which is better for most of them.

**Measure.** The share of tasks for which the first 5 results have **every** needed tool. For the recorded agent, the share of the first searches that have a needed tool in the first 3, because its own search showed 3.

## All of them

The request of the user → the words of a model, in %, by the mean of the last ones:

| Search | Ranks by | OTS-MCP-1k | LiveMCPBench | ITC | Mean, a model's words | Recorded agent |
|---|---|---:|---:|---:|---:|---:|
| *MiniLM L6, English* | meaning | 71.5 → 84.2 | 20.2 → 40.1 | 1.9 → 62.5 | 62.2 | 68.8 |
| toolcue | BM25 | 59.5 → 78.8 | 18.1 → 41.8 | 8.7 → 65.7 | 62.1 | 71.0 |
| *BGE small, English* | meaning | 65.0 → 84.2 | 16.0 → 36.2 | 6.8 → 63.8 | 61.4 | 73.1 |
| OpenCode, code mode | BM25 | 47.0 → 80.7 | 12.8 → 38.3 | 7.8 → 65.0 | 61.3 | 66.7 |
| *E5 small, many languages* | meaning | 45.0 → 84.5 | 12.8 → 35.5 | 24.3 → 63.8 | 61.2 | 76.3 |
| Strands Agents, TypeScript | BM25 | 57.0 → 79.0 | 18.1 → 37.2 | 5.8 → 63.1 | 59.8 | 64.5 |
| Ratel, without its embedding model | BM25 | 47.0 → 76.0 | 18.1 → 35.5 | 6.8 → 66.0 | 59.2 | 59.1 |
| Codex, function tools | BM25 | 57.0 → 76.2 | 17.0 → 33.7 | 6.1 → 64.4 | 58.1 | 66.7 |
| Pi | BM25 | 18.0 → 76.5 | 11.7 → 34.8 | 5.8 → 61.5 | 57.6 | 58.1 |
| LiveKit Agents | BM25 | 40.5 → 78.2 | 12.8 → 31.2 | 6.8 → 62.5 | 57.3 | 67.7 |
| FastMCP | BM25 | 44.5 → 78.0 | 14.9 → 31.9 | 7.8 → 61.5 | 57.1 | 68.8 |
| Haystack | BM25 | 32.0 → 75.0 | 9.6 → 33.3 | 5.8 → 62.1 | 56.8 | 61.3 |
| LangChain | BM25 | 38.5 → 77.7 | 13.8 → 32.6 | 4.9 → 59.9 | 56.7 | 68.8 |
| Codex, MCP tools | BM25 | 55.0 → 68.7 | 17.0 → 33.0 | 5.8 → 59.2 | 53.6 | 62.4 |
| LibreChat | BM25 | 11.5 → 72.8 | 3.2 → 30.1 | 4.9 → 57.6 | 53.5 | 41.9 |
| Mastra | BM25 | 49.0 → 77.0 | 17.0 → 33.3 | 8.7 → 36.2 | 48.9 | 62.4 |
| rig | words counted | 17.5 → 72.2 | 6.4 → 33.0 | 5.8 → 39.2 | 48.1 | 53.8 |
| TanStack AI | words counted | 11.5 → 67.5 | 5.3 → 25.5 | 6.8 → 49.8 | 47.6 | 48.4 |
| Pydantic AI, `keywords` | words counted | 8.0 → 64.8 | 1.1 → 23.8 | 6.8 → 49.2 | 45.9 | 34.4 |
| AI SDK | words counted | 17.5 → 65.7 | 4.3 → 28.7 | 8.7 → 43.4 | 45.9 | 53.8 |
| Qwen Code | words counted | 41.0 → 67.3 | 9.6 → 28.4 | 5.8 → 39.5 | 45.1 | 60.2 |
| zeroclaw | words counted | 6.5 → 57.7 | 4.3 → 20.9 | 4.9 → 45.3 | 41.3 | 44.1 |
| MCP adapter for Pi | words counted | 0.0 → 39.7 | 0.0 → 11.0 | 0.0 → 18.1 | 22.9 | 12.9 |

Two of these have got another rule since: [zeroclaw](https://github.com/zeroclaw-labs/zeroclaw/pull/13715) on its main branch, which brings its mean to 53.6, and [TanStack AI](https://github.com/TanStack/ai/pull/2671) in 1.17.0, which has 57.1. The embedding model of the recorded agent reaches 59.1 in the last column. It had to find the server first, and then the tool.

**How sure is the order?** The sets are small, so the mean of a search can be off by 4 points. The differences are surer than that, because all searches get the same tasks. Against `toolcue`, OpenCode, Strands Agents and the three embedding models are level, which means that their distance can be chance. All others are behind, by 3 points or more, when each one is compared alone. Among so many comparisons, though, some look sure by chance. Counted [for all of them at once](https://github.com/AbderrhmanAbdellatif/tool-search-benchmark#how-sure-is-the-order), Ratel, FastMCP and Codex with function tools are level with `toolcue` too. `toolcue` was tuned on [four other sets](BENCHMARK.md#data) and never on these. [`intervals.py`](../benchmark/intervals.py) prints all intervals.

## Who writes the query

The three models are not equally good at it, and small open models can do harm. Every needed tool in the first 5, with the search of `toolcue`:

| Who writes the query | OTS-MCP-1k | LiveMCPBench |
|---|---:|---:|
| The user | 59.5 | 18.1 |
| Claude Opus 5.6 | 82.0 | 48.9 |
| Claude Sonnet 5.6 | 83.0 | 45.7 |
| Claude Haiku 5.5 | 71.5 | 30.9 |
| Qwen2.5 3B, two runs | 39.0, 45.0 | 14.9, 9.6 |
| Gemma 4 E4B | 39.3 \* | 10.6 |

\* The first 150 of the 200 requests.

The small ones write one line where the task needs several tools, or words that are too general. When the request itself is searched too, they end [a little above it](BENCHMARK.md#small-open-models). Between Opus and Haiku, the middle one of the word searches with BM25 loses 15 points on the mean of the three sets. That is more than there is between the best and the weakest of these searches.

## Words or meaning?

Three small embedding models, from 90 to 130 MB, search all tools at once. Every needed tool in the first 5, with the words of a model, and the distance of the mean from `toolcue` with its 95% interval:

| Search | OTS-MCP-1k | LiveMCPBench | ITC | Mean | Distance |
|---|---:|---:|---:|---:|---:|
| toolcue | 78.8 | 41.8 | 65.7 | 62.1 |  |
| MiniLM L6, English | 84.2 | 40.1 | 62.5 | 62.2 | +0.1 (-3.0 to +3.2) |
| BGE small, English | 84.2 | 36.2 | 63.8 | 61.4 | -0.8 (-3.8 to +2.4) |
| E5 small, many languages | 84.5 | 35.5 | 63.8 | 61.2 | -0.9 (-4.2 to +2.3) |
| MiniLM L6 and toolcue | 84.7 | 41.8 | 68.3 | 64.9 | +2.8 (+0.8 to +4.8) |
| BGE small and toolcue | 85.3 | 41.8 | 67.3 | 64.8 | +2.7 (+0.7 to +4.8) |
| E5 small and toolcue | 86.3 | 36.9 | 69.9 | 64.4 | +2.2 (+0.0 to +4.4) |

The language model has already understood the request, so its words are close to those of the tools, and a small model that knows meaning adds little to that alone. It makes other mistakes, though. Joined with a word search by [reciprocal rank fusion](../benchmark/embed.py), each of the three finds more than either side does by itself, on the mean of the sets.

The file of E5 small is stored in 8 bits, and its results changed a little from run to run, because the texts of equal length came in another order each time. They now have a fixed one. Measured three more times, its distance from `toolcue` was between -0.3 and -1.0 points. With the searches of the recorded agent it reached 72% on average, and not the 76.3% of the first table. The two other models gave the same results again.

The requests themselves are another matter. There MiniLM finds 72% of OTS-MCP-1k against 60%, and only the one that knows many languages finds a quarter of the requests in another script.

## More tools, or whole servers

If 5 results miss a tool, an agent can load more of them. It can also open the servers that the results come from, and take all of their tools: this is what a group of tools would do. LiveMCPBench again, the mean of the three models, with the searches of `toolcue` and OpenCode:

| What the agent loads | Every needed tool: toolcue | OpenCode | Tools | Tokens, about |
|---|---:|---:|---:|---:|
| The first 5 results | 41.8 | 38.3 | 5 | 1,000 |
| The first 10 | 49.3 | 48.9 | 10 | 2,100 |
| The first 20 | 59.6 | 58.2 | 20 | 4,200 |
| All tools of the servers in the first 3 | 57.4 | 55.7 | 26 | 5,300 |
| All tools of the servers in the first 5 | 65.6 | 64.5 | 42 | 8,600 |
| Everything | 100 | 100 | 525 | 100,000 |

- A search and a group add to each other: the servers of the first 5 results have every needed tool for two thirds of the tasks, at a tenth of the tokens of the whole catalog.
- A whole server is a coarse group. For the same tokens, more single tools find about as much.
- A number that follows the scores is a little cheaper than a fixed one. All results of `toolcue` with at least 30% of the best score, 15 at most, have every needed tool for 74% of the tasks, the mean of the three sets, in 1,590 tokens. The first 14 need 2,010 for that. The 30% were chosen on these tasks, so expect less.
- 46 of the 94 tasks need tools of two or three servers. A group within one server cannot hold these.

The size of the catalog costs less than one may think. OTS-MCP-1k with other tools of the set drawn at random around the needed ones, the mean of the three models:

| Tools in the catalog | First 5: toolcue | OpenCode | First 10: toolcue | OpenCode | First 20: toolcue | OpenCode |
|---:|---:|---:|---:|---:|---:|---:|
| 50 | 93.1 | 95.6 | 98.1 | 98.6 | 99.7 | 99.5 |
| 100 | 91.5 | 93.9 | 96.7 | 97.6 | 99.1 | 99.3 |
| 250 | 87.9 | 89.4 | 94.8 | 95.3 | 97.9 | 98.2 |
| 500 | 83.1 | 85.7 | 92.3 | 92.6 | 96.7 | 96.7 |
| 1,000 | 78.8 | 80.7 | 88.2 | 88.8 | 94.2 | 94.3 |

With 20 times as many tools, the first 5 lose about 15 points, and the first 20 only 5.

## What matters in a word search

The searches differ in many parts at once, so the table above does not say which part counts. Here is one plain search, [the textbook BM25](../benchmark/parts.py) over the name, the description and the names of the parameters. It splits names into words, and each line is a search of its own. Then one part is changed at a time. The mean of the three sets, the request → the words of a model, and the difference of the last ones with its 95% interval:

| Change | Every needed tool in the first 5 | Difference |
|---|---:|---:|
| The textbook rule | 19.7 → 58.1 |  |
| Only tools that have 60% of the words | 0.0 → 18.5 | -39.6 (-43.6 to -35.7) |
| Only names, without descriptions | 20.4 → 51.4 | -6.7 (-10.4 to -3.1) |
| Every word counts the same, however common it is | 10.9 → 52.6 | -5.5 (-7.6 to -3.4) |
| Repeated words count once, and length does not matter | 7.7 → 53.8 | -4.3 (-6.6 to -2.0) |
| `create_event` stays one word | 21.1 → 54.2 | -4.0 (-6.1 to -1.9) |
| Singular and plural are different words | 19.4 → 56.4 | -1.7 (-3.4 to -0.1) |
| Without the names of the parameters | 20.6 → 56.8 | -1.3 (-2.4 to -0.3) |
| All lines are one search | 19.0 → 56.9 | -1.2 (-2.6 to +0.1) |
| `createEvent` stays one word | 20.5 → 57.6 | -0.5 (-2.0 to +1.0) |
| `GitHub` is git, hub and github | 19.4 → 58.6 | +0.5 (-0.3 to +1.5) |
| With the descriptions of the parameters | 20.3 → 58.8 | +0.7 (-0.6 to +2.0) |
| Words of the name count three times | 20.4 → 59.1 | +1.0 (-0.1 to +2.2) |
| The last three together | 21.6 → 59.7 | +1.6 (-0.2 to +3.5) |

- **A threshold is the worst idea.** A model writes several words for the same thing, and no tool has them all. The MCP adapter for Pi drops tools with less than 60% of the words: 74% of the first searches of the recorded agent then find nothing. LibreChat holds back tools that cover too little of a query, and loads none for 17% of these searches.
- **Rare words, whole descriptions and split names each bring 4 to 7 points.** Seven of the searches above count "get" as much as "calendar".
- **The fine points bring little.** The textbook rule finds more than eight of the twelve other searches with BM25. `toolcue` is 4 points ahead of it (1.3 to 6.7), and joining `toolcue` with an embedding model brings 2 to 3 more.
- **Other languages are the exception.** Chinese has no spaces between its words, and 13 of the 18 other projects find the tools for [fewer than 13% of the Chinese requests](BENCHMARK.md#other-languages). zeroclaw was one of them, and is not any more.

## How long it takes

Some searches read all tools again for each query. Others make an index first. So there are two times: until the first result, in a process that has just started, and for each search after it. In milliseconds, with the lines that Claude Opus 5.6 wrote for OTS-MCP-1k:

| Search | In | 1,000 tools: first result | Each other | 10,000 tools: first result | Each other |
|---|---|---:|---:|---:|---:|
| toolcue | Rust | 15 | 0.013 | 174 | 0.029 |
| | Python | 19 | 0.011 | 191 | 0.030 |
| | JavaScript | 88 | 0.17 | 477 | 0.15 |
| Codex, MCP tools \* | Rust | 33 | 0.047 | 227 | 0.40 |
| Codex, function tools \* | Rust | 40 | 0.099 | 336 | 0.73 |
| Ratel, without its embedding model | Rust | 69 | 0.14 | 634 | 2.2 |
| zeroclaw \* | Rust | 0.8 | 0.19 | 9.7 | 1.6 |
| Mastra | JavaScript | 47 | 0.52 | 611 | 22 |
| rig \* | Rust | 4.9 | 0.63 | 37 | 5.9 |
| OpenCode, code mode | JavaScript | 171 | 1.4 | 511 | 3.4 |
| Qwen Code \* | JavaScript | 9.4 | 1.6 | 66 | 18 |
| LiveKit Agents | Python | 56 | 1.7 | 545 | 27 |
| LangChain | Python | 15 | 1.9 | 150 | 35 |
| Haystack | Python | 46 | 3.2 | 1,272 | 55 |
| FastMCP | Python | 22 | 3.6 | 273 | 58 |
| AI SDK | JavaScript | 13 | 4.3 | 61 | 35 |
| TanStack AI | JavaScript | 8.8 | 5.8 | 56 | 46 |
| Pydantic AI, `keywords` | Python | 7.1 | 6.7 | 65 | 59 |
| Strands Agents, TypeScript | JavaScript | 20 | 11 | 145 | 98 |
| Pi | JavaScript | 79 | 39 | 470 | 342 |
| MCP adapter for Pi | JavaScript | 51 | 29 | 311 | 327 |
| LibreChat | JavaScript | 130 | 70 | 688 | 669 |

\* Its rule, written again for this benchmark.

- **For one user it hardly matters.** A model takes seconds to write the query and to read the answer. Even the slowest search here is a small part of that among 1,000 tools.
- **For a server it does.** Python and JavaScript do one thing at a time, so a search of 50 milliseconds holds up everyone else in the process. Twenty of them in a second, and there is no time left for anything else.
- **An index has to pay for itself.** In JavaScript, the first result of `toolcue` comes later than that of the searches without an index. Against the AI SDK it has caught up after 20 searches among 1,000 tools.

These are single searches, one after the other, on one core of a cloud machine (Intel Xeon, 2.1 GHz), the median of three to five runs. In a framework, more is added: an integration of `toolcue` compares the tools with those of the last search, which takes 0.2 to 0.6 milliseconds for 1,000 tools in Python and 0.3 to 1.3 in JavaScript. [`speed.py`](../benchmark/speed.py), [`speed.mjs`](../benchmark/speed.mjs) and the `speed` command of the [Rust benchmark](../benchmark/src/speed.rs) measure it.

## What this does not show

- Whether an agent finishes more tasks. It can search again, and it can fail with the right tools.
- Searches that are closed, such as those of the APIs of OpenAI and Anthropic, and large embedding models.
- What a model searches for when nobody tells it how. The three models here had the text of `HOW_TO_SEARCH`, and one of them, Claude Opus 5.6, wrote its searches during the work on this library.
- Strong models of other companies. [`agent.py`](../benchmark/agent.py) asks the one that you use.
- Groups that the author of a server made with care. A server is the only group that these sets have.

## Repeat it

The outcome of every search for every task is in [`outcomes`](../benchmark/outcomes), a file for each model that wrote the queries. This prints all tables with their intervals, and needs nothing but numpy:

```sh
git clone https://github.com/AbderrhmanAbdellatif/toolcue && cd toolcue/benchmark
python3 intervals.py outcomes/*.jsonl
```

To compare a search of your own, write its outcomes to such files too. In Python that takes a few lines: `written` and `recorded` of [`shared.py`](../benchmark/shared.py) take a function that gets a query and returns the names of the tools.

To make the outcomes again:

```sh
python3 prepare.py data                              # downloads the data, about 130 MB
TOOLCUE_SEARCHES=searches-claude-sonnet-5-6.json python3 prepare.py data-sonnet
TOOLCUE_SEARCHES=searches-claude-haiku-5-5.json python3 prepare.py data-haiku

export TOOLCUE_DETAILS=opus.jsonl                    # then the same with data-sonnet and data-haiku
cargo run --release --features ratel -- data agent   # Codex, Ratel, rig, zeroclaw, toolcue
pip install "../python[pydantic-ai,fastmcp,langchain,livekit]" haystack-ai
python3 frameworks.py data agent                     # the Python frameworks
pip install onnxruntime "tokenizers>=1"
python3 embed.py data agent                          # the embedding models, downloads 360 MB
(cd ../js && npm ci && npm run build)
npm install --no-save ai@7.1.20 @mastra/core@1.91.0 @strands-agents/sdk@1.30.0 zod@4 \
  @earendil-works/pi-coding-agent@1.11.0 ../js
node frameworks.mjs data agent                       # AI SDK, Mastra, Strands Agents, Pi
npm install --no-save @opencode/codemode@2.6.7 effect@4.1.0 @tanstack/ai@1.16.0 \
  @librechat/agents@4.2.41 pi-mcp-adapter@7.0.1 ../js
node agents.mjs data agent                           # OpenCode, TanStack AI, LibreChat, Qwen Code

python3 intervals.py opus.jsonl sonnet.jsonl haiku.jsonl
node lookups.mjs data data-sonnet data-haiku         # more tools, whole servers, catalog size
python3 parts.py data data-sonnet data-haiku         # a plain BM25, one part changed at a time

cargo run --release --features ratel -- data speed   # how long the searches take, 2 minutes
python3 speed.py                                     # 3 minutes
node speed.mjs                                       # 40 minutes
```

A search is missing, or a number is wrong? Please [add or correct it in the benchmark](https://github.com/AbderrhmanAbdellatif/tool-search-benchmark/blob/main/CONTRIBUTING.md), or [open an issue](https://github.com/AbderrhmanAbdellatif/toolcue/issues).
