# Benchmark

How often does a search return the tools that a request needs? Nineteen sets of tools and requests, the searches of 18 open agents and frameworks, three small embedding models, and `toolcue`.

Most tables here give a search the request of a user as it is. In an agent, a model writes the search, and then all numbers are higher: see [Searches that a model wrote](#searches-that-a-model-wrote). [TOOL-SEARCHES.md](TOOL-SEARCHES.md) has all 19 projects in one table, and what follows for agents.

## Repeat it

```sh
python3 benchmark/prepare.py                    # downloads the data, about 130 MB
cd benchmark
cargo run --release                             # about 5 minutes on two cores
cargo run --release -- data agent               # searches that a model wrote, 10 seconds
cargo run --release -- data learn               # what learning adds, about 2 minutes
cargo run --release -- data speed               # time, about 2 minutes
cargo run --release --features ratel            # adds Ratel

pip install "../python[pydantic-ai,fastmcp,langchain,livekit]" haystack-ai
python3 frameworks.py                           # the Python frameworks, about 30 minutes
pip install onnxruntime "tokenizers>=1"
python3 embed.py data agent                     # embedding models, downloads 360 MB, 15 minutes
python3 agent.py claude-haiku-5-5               # asks a model of your choice for its searches
python3 suppliers.py                            # the suppliers, downloads 100 MB more
python3 teach.py                                # what one model teaches another, half a minute
python3 parts.py                                # a plain BM25, one part changed at a time, 10 seconds
python3 allowed.py                              # users who may use only some tools, 2 minutes
python3 pushy.py                                # a tool that wants to be found, 5 minutes
python3 crowded.py                              # the same searches in larger catalogs, 25 minutes
python3 translated.py                           # the same requests in seven languages, 2 minutes
python3 tasks.py http://127.0.0.1:11434/v1 qwen3:0.6b   # a model does whole tasks, hours
cargo run --release -- data scale               # up to a million tools, 2 minutes and 3 GB

(cd ../js && npm ci && npm run build)
npm install --no-save ai@7.1.20 @mastra/core@1.91.0 @strands-agents/sdk@1.30.0 zod@4 \
  @earendil-works/pi-coding-agent@1.11.0 ../js
node frameworks.mjs                             # the TypeScript frameworks and Pi, about an hour
npm install --no-save @opencode/codemode@2.6.7 effect@4.1.0 @tanstack/ai@1.16.0 \
  @librechat/agents@4.2.41 pi-mcp-adapter@7.0.1 ../js
node agents.mjs                                 # OpenCode, TanStack AI, LibreChat and others, hours
node languages.mjs                              # 52 languages, downloads 40 MB, a minute
node hinglish.mjs                               # Hindi in Latin letters, downloads 3 MB, half a minute
node findable.mjs                               # examples in descriptions, about 10 minutes
python3 findable.py                             # the same with embedding models, 2 minutes
node known.mjs                                  # examples in 525 tools of 69 servers, half a minute
python3 known.py                                # the same with embedding models, 5 minutes
node whole.mjs                                  # examples in 17 popular servers, which it starts
node instructions.mjs                           # the instructions of these servers, which it starts
node learned.mjs                                # words from past sessions, 3 minutes
python3 runs.py                                 # downloads public runs of seven agents, 23 MB
python3 rights.py                               # how long to log before you turn tools off, half a minute
node mistakes.mjs                               # calls that keep failing, 2 seconds
node hints.mjs 10                               # what Claude Code does with a hint, 20 short sessions
```

Those from `findable.mjs` on, but for `rights.py`, are about definitions and not about searches: [CHECK.md](CHECK.md#what-helps) and [WRAP.md](WRAP.md#what-it-brings) have their results. [`ported.mjs`](../benchmark/ported.mjs) compares the searches that `toolcue check` repeats with the originals.

`prepare.py` reads every dataset from its own source at a fixed revision. Only a sample of 195 Arabic requests and the translations of 39 others are kept in this repository.

## What is compared

| Name | Rule | Source |
|---|---|---|
| zeroclaw | Counts the words of the request that occur anywhere in `server__name description` | [`tool_search.rs`](https://github.com/zeroclaw-labs/zeroclaw/blob/50241cd/crates/zeroclaw-tools/src/tool_search.rs), `50241cd` |
| rig | 3 points for a word of the name, 2 for a part of it, 1 for a word of the description | [`tool_search.rs`](https://github.com/0xPlaygrounds/rig/blob/f84883b/corpus/base/src/tool_search.rs), `f84883b` |
| Codex, MCP tools | BM25 (`bm25` 2.3.2) over names, server, description and parameter names | [`mcp.rs`](https://github.com/openai/codex/blob/acf9ff2/codex-rs/core/src/tools/handlers/mcp.rs), `acf9ff2` |
| Codex, function tools | The same over name, description, and parameter names and descriptions | [`tool_search.rs`](https://github.com/openai/codex/blob/acf9ff2/codex-rs/tools/src/tool_search.rs), `acf9ff2` |
| Ratel (BM25) | [`ratel-ai-core`](https://crates.io/crates/ratel-ai-core) 0.12.0-rc.7 without its embedding model | the published crate |

These are search rules and not products. The first four are rebuilt in [`methods.rs`](../benchmark/src/methods.rs) from the source above, because they cannot be called alone. For zeroclaw and rig the agents' own code was also run on four of the datasets, and it gave the same numbers. The Codex rules were checked by reading only. In a real session Codex also indexes the instructions of an MCP server, which these datasets do not have, and zeroclaw lists the names of all tools in its prompt. On 26 December 2026, zeroclaw got [another rule](https://github.com/zeroclaw-labs/zeroclaw/pull/13715) on its main branch. The numbers here are those of the one before, and [tool-search-benchmark](https://github.com/AbderrhmanAbdellatif/tool-search-benchmark) has those of the new one.

## Data

| Dataset | Use | Tools | Requests | Tools per request | Source |
|---|---|---:|---:|---:|---|
| `bfcl_written`: BFCL v4, written | tuning | 1,287 | 1,000 | 1.3 | [gorilla](https://github.com/ShishirPatil/gorilla), Apache-2.0 |
| `seal_dev`: Seal-Tools, dev | tuning | 4,076 | 700 | 2.6 | [Seal-Tools](https://github.com/fairyshine/Seal-Tools), Apache-2.0 |
| `metatool_single`: MetaTool, one tool, 2,000 drawn | tuning | 199 | 2,000 | 1.0 | [MetaTool](https://github.com/HowieHwong/MetaTool), MIT |
| `toolret_apigen`: APIGen in ToolRet | tuning | 3,605 | 1,000 | 1.3 | [MFTR](https://github.com/LittleDinoC/MFTR) |
| `ots_mcp_1k`: OTS-MCP-1k | test | 1,000 | 200 | 1.5 | [OpenToolSearch](https://github.com/ai3inc/opentoolsearch), Apache-2.0 |
| `livemcpbench`: LiveMCPBench | test | 525 | 94 | 2.7 | [LiveMCPBench](https://github.com/icip-cas/LiveMCPBench), Apache-2.0 |
| `livemcp_agent`: [searches of its agent](#a-recorded-agent) | test | 525 | 277 | one of 3.3 | LiveMCPBench |
| `toolret_toolbench`: ToolBench in ToolRet | test | 14,059 | 1,099 | 2.4 | MFTR |
| `toolret_apibank`: API-Bank in ToolRet | test | 101 | 101 | 1.7 | MFTR |
| `toolret_toolink`: Toolink in ToolRet | test | 1,804 | 497 | 2.1 | MFTR |
| `toolret_gorilla`: Gorilla, Hugging Face, in ToolRet | test | 907 | 500 | 1.0 | MFTR |
| `bfcl_live`: BFCL v4, live | test | 1,287 | 1,351 | 1.0 | gorilla |
| `seal_test`: Seal-Tools, out of domain | test | 4,076 | 654 | 3.0 | Seal-Tools |
| `metatool_multi`: MetaTool, two tools | test | 199 | 497 | 2.0 | MetaTool |
| `acebench_zh`: ACEBench, Chinese | test | 1,316 | 500 | 1.1 | [ACEBench](https://github.com/ACEBench/ACEBench), MIT |
| `itc_zh`: International Tool Calling, Chinese | test | 2,782 | 211 | 1.0 | [ITC](https://github.com/QingChengLineOne/International-Tool-Calling-ITC-dataset), no license stated |
| `itc_all`: the same, all languages, for [learning](#learning) | test | 3,757 | 1,632 | 1.0 | ITC |
| `arabic_dev`: Arabic Function Calling, 146 rows | tuning | 36 | 146 | 1.0 | [Arabic Function Calling](https://huggingface.co/datasets/HeshamHaroon/Arabic_Function_Calling), Apache-2.0 |
| `arabic_test`: the same, 49 other rows | test | 36 | 49 | 1.0 | the same |

**Tuning and test.** Every setting of `toolcue` was chosen on the four English tuning sets, and the Arabic rules were written with `arabic_dev`. The test sets were run when the settings were final, and nothing was changed because of them. How the settings of learning were chosen is [further down](#learning). Two things to know:

- `bfcl_live`, `seal_test` and `metatool_multi` have their own requests, but share their tools with a tuning set. They flatter `toolcue` more than the other six, so the tables also give the mean of those six alone.
- An early prototype had been tried on `bfcl_live` before the tuning started.

**Conversion.** BFCL defines some tools more than once, and the longest definition is used. LiveMCPBench names the needed tools in its annotators' notes, and a tool of the same name on another server is accepted. MetaTool has no parameters. The ToolRet sets come from the [MFTR](https://github.com/LittleDinoC/MFTR) repository, which states no license. From ACEBench come the parts with one user goal and an answer; what the user says in several turns is joined. From ITC come the tasks with Chinese text in both the request and the needed tool, among the tools of all its test tasks.

## Test data

Three measures: whether every needed tool is in the first 5 results, nDCG@10, and whether the first result is a needed tool.

**Every needed tool in the first 5, % of requests**

| Method | ots_mcp_1k | livemcpbench | toolret_toolbench | toolret_apibank | toolret_toolink | toolret_gorilla | bfcl_live | seal_test | metatool_multi | Mean of the first 6 | Mean |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| zeroclaw | 6.5 | 4.3 | 1.3 | 28.7 | 21.9 | 9.6 | 36.3 | 6.3 | 4.8 | 12.0 | 13.3 |
| rig | 17.5 | 6.4 | 3.3 | 20.8 | 6.4 | 10.6 | 32.4 | 7.8 | 3.8 | 10.8 | 12.1 |
| Codex, MCP tools | 55.0 | 17.0 | 17.5 | 38.6 | 34.2 | 34.0 | 60.0 | 35.6 | 21.7 | 32.7 | 34.9 |
| Codex, function tools | 57.0 | 17.0 | 29.5 | 40.6 | 34.2 | 32.8 | 73.8 | 45.3 | 22.1 | 35.2 | 39.1 |
| Ratel (BM25) | 47.0 | 18.1 | 23.9 | 42.6 | 26.4 | 32.2 | 83.8 | 49.8 | 35.6 | 31.7 | 39.9 |
| toolcue | 59.5 | 18.1 | 38.1 | 42.6 | 36.6 | 32.4 | 78.5 | 80.7 | 39.8 | 37.9 | 47.4 |

**nDCG@10**

| Method | ots_mcp_1k | livemcpbench | toolret_toolbench | toolret_apibank | toolret_toolink | toolret_gorilla | bfcl_live | seal_test | metatool_multi | Mean of the first 6 | Mean |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| zeroclaw | 9.4 | 8.8 | 4.2 | 31.8 | 23.9 | 7.8 | 31.8 | 18.9 | 24.6 | 14.3 | 17.9 |
| rig | 23.1 | 17.9 | 8.5 | 30.3 | 16.3 | 9.0 | 27.2 | 17.8 | 19.0 | 17.5 | 18.8 |
| Codex, MCP tools | 54.9 | 35.0 | 36.7 | 53.4 | 42.3 | 27.3 | 52.6 | 76.3 | 47.0 | 41.6 | 47.3 |
| Codex, function tools | 58.5 | 32.6 | 49.5 | 54.0 | 44.6 | 27.2 | 63.4 | 84.3 | 46.4 | 44.4 | 51.2 |
| Ratel (BM25) | 51.1 | 35.4 | 44.3 | 55.7 | 40.7 | 26.7 | 74.5 | 85.7 | 54.7 | 42.3 | 52.1 |
| toolcue | 63.1 | 38.2 | 58.0 | 57.8 | 45.7 | 27.8 | 70.0 | 95.1 | 57.9 | 48.4 | 57.1 |

**A needed tool in first place, % of requests**

| Method | ots_mcp_1k | livemcpbench | toolret_toolbench | toolret_apibank | toolret_toolink | toolret_gorilla | bfcl_live | seal_test | metatool_multi | Mean of the first 6 | Mean |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| zeroclaw | 7.0 | 8.5 | 3.8 | 21.8 | 21.3 | 3.6 | 21.5 | 21.7 | 17.5 | 11.0 | 14.1 |
| rig | 17.5 | 13.8 | 8.0 | 20.8 | 20.5 | 5.2 | 16.4 | 17.6 | 13.9 | 14.3 | 14.9 |
| Codex, MCP tools | 44.0 | 33.0 | 34.9 | 47.5 | 36.6 | 15.6 | 37.9 | 83.8 | 33.0 | 35.3 | 40.7 |
| Codex, function tools | 47.5 | 29.8 | 46.4 | 48.5 | 44.5 | 15.0 | 46.3 | 92.8 | 31.8 | 38.6 | 44.7 |
| Ratel (BM25) | 43.0 | 33.0 | 40.9 | 49.5 | 42.5 | 15.4 | 59.3 | 94.2 | 39.2 | 37.4 | 46.3 |
| toolcue | 54.0 | 38.3 | 56.0 | 56.4 | 45.7 | 18.6 | 55.3 | 98.0 | 47.7 | 44.8 | 52.2 |

`toolcue` is not first everywhere. Ratel is ahead on `bfcl_live`, and the Codex rule for MCP tools finds more complete sets on `toolret_gorilla`. The first is mostly one tool: 94 of the 1,351 requests are for a function that finds films, next to others that do nearly the same. If each tool counts once, Ratel reaches 81.2 and `toolcue` 81.0. The Codex rows move by up to one point from run to run, because the `bm25` crate returns equal scores in random order.

### How sure are these differences?

`toolcue` minus the better Codex rule, in points, with 95% intervals:

| Dataset | Requests | Every tool in the first 5 | nDCG@10 | First place |
|---|---:|---:|---:|---:|
| ots_mcp_1k | 200 | +2.5 (-2.0 to +7.0) | +4.6 (+1.5 to +7.8) | +6.5 (+0.0 to +13.0) |
| livemcpbench | 94 | +1.1 (+0.0 to +3.2) | +5.6 (+1.5 to +10.0) | +8.5 (+1.1 to +17.0) |
| toolret_toolbench | 1099 | +8.6 (+6.4 to +11.1) | +8.4 (+7.0 to +9.9) | +9.3 (+6.6 to +12.0) |
| toolret_apibank | 101 | +2.0 (-2.0 to +5.9) | +3.8 (+0.4 to +7.5) | +7.9 (+1.0 to +14.9) |
| toolret_toolink | 497 | +2.6 (+1.0 to +4.4) | +1.2 (-0.3 to +2.6) | +1.4 (-0.6 to +3.4) |
| toolret_gorilla | 500 | -0.4 (-3.2 to +2.4) | +0.5 (-1.3 to +2.3) | +3.6 (+1.2 to +6.0) |
| bfcl_live | 1351 | +4.7 (+2.7 to +6.7) | +6.6 (+5.2 to +7.9) | +9.0 (+6.8 to +11.3) |
| seal_test | 654 | +35.5 (+31.7 to +39.3) | +10.9 (+9.7 to +12.0) | +5.2 (+3.2 to +7.3) |
| metatool_multi | 497 | +17.7 (+14.3 to +21.3) | +11.5 (+9.7 to +13.3) | +15.5 (+11.3 to +19.7) |

The interval comes from drawing the requests of a set again 5,000 times. Where it includes zero, the set is too small or the two rules are too close to tell. On the six sets with new tools, `toolcue` is clearly ahead on ToolBench and close to Codex on the others when all tools must be in the first 5. The lead in nDCG@10 and in first place is clearer.

### Without filler words

zeroclaw and rig ask the model for a few keywords, and here they got whole sentences. So the same requests again, without the 129 words of [`fillers.txt`](../benchmark/fillers.txt), such as "the", "I" or "please":

**Every needed tool in the first 5, % of requests**

| Method | ots_mcp_1k | livemcpbench | toolret_toolbench | toolret_apibank | toolret_toolink | toolret_gorilla | bfcl_live | seal_test | metatool_multi | Mean of the first 6 | Mean |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| zeroclaw | 35.5 | 9.6 | 12.5 | 37.6 | 20.9 | 21.6 | 57.8 | 23.7 | 16.9 | 22.9 | 26.2 |
| rig | 53.0 | 14.9 | 18.5 | 39.6 | 11.7 | 22.2 | 54.0 | 26.1 | 26.2 | 26.6 | 29.6 |
| Codex, MCP tools | 55.0 | 18.1 | 17.4 | 38.6 | 33.4 | 33.2 | 60.4 | 35.5 | 22.9 | 32.6 | 34.9 |
| Codex, function tools | 59.0 | 17.0 | 29.4 | 40.6 | 33.6 | 32.8 | 73.4 | 46.3 | 22.5 | 35.4 | 39.4 |
| Ratel (BM25) | 52.0 | 19.1 | 25.5 | 42.6 | 26.6 | 32.2 | 83.9 | 49.7 | 39.8 | 33.0 | 41.3 |
| toolcue | 59.5 | 18.1 | 37.6 | 41.6 | 36.6 | 32.0 | 77.3 | 78.6 | 40.0 | 37.6 | 46.8 |

zeroclaw and rig find about twice as many this way, because they count every word of the request, "the" as much as "calendar". For the others little changes: they give rare words more weight, and `toolcue` drops most of these words itself.

## Other languages

Requests and descriptions are both in Chinese, or both in Arabic. Names are mostly English.

**Every needed tool in the first 5, % of requests**

| Method | acebench_zh | itc_zh | arabic_test |
|---|---:|---:|---:|
| zeroclaw | 0.4 | 0.0 | 49.0 |
| rig | 1.0 | 1.9 | 44.9 |
| Codex, MCP tools | 73.4 | 49.8 | 53.1 |
| Codex, function tools | 85.0 | 55.9 | 55.1 |
| Ratel (BM25) | 79.8 | 57.8 | 59.2 |
| toolcue | 96.8 | 74.4 | 83.7 |

**nDCG@10**

| Method | acebench_zh | itc_zh | arabic_test |
|---|---:|---:|---:|
| zeroclaw | 0.4 | 0.0 | 47.0 |
| rig | 0.9 | 1.4 | 41.5 |
| Codex, MCP tools | 66.4 | 41.5 | 49.9 |
| Codex, function tools | 81.1 | 49.7 | 52.9 |
| Ratel (BM25) | 76.7 | 50.8 | 52.3 |
| toolcue | 95.1 | 66.0 | 80.1 |

zeroclaw and rig split the request at spaces, and Chinese has none. The `bm25` crate that Codex uses writes every character as a Latin syllable ("tian", "qi"), and `toolcue` uses pairs of characters. For Arabic, `toolcue` has rules of its own, described in [DESIGN.md](DESIGN.md). They were written with `arabic_dev` at hand, and `arabic_test` was scored once, at the end.

Models wrote these requests for the tools in the set, so they share more words with the descriptions than real ones do. The Arabic set has only 36 tools and 49 requests: one request is two points.

### The same requests in 52 languages

[MASSIVE](https://github.com/alexa/massive) 1.1 (CC BY 4.0) has requests to a voice assistant, such as "wake me up at nine am on friday", in 52 languages, and says which of 60 things each one is for. Here each of the 60 is a tool. Five requests of the training part are its description, and its name says nothing. The requests are the 2,974 of the test part. These are no real tools: the test says how well `toolcue` reads a language, and not how it does with a catalog in that language.

| Language | Right tool in the first 5, 0.12.0 | 0.13.0 | Right tool first, 0.12.0 | 0.13.0 |
|---|---:|---:|---:|---:|
| Thai | 52.3 | 67.9 | 29.5 | 40.3 |
| Khmer | 52.2 | 63.7 | 27.5 | 35.8 |
| Burmese | 61.4 | 70.8 | 33.7 | 42.4 |
| Vietnamese | 70.1 | 71.5 | 42.5 | 42.8 |
| Vietnamese, typed without marks | 56.9 | 71.0 | 31.8 | 42.8 |
| Greek | 60.9 | 62.7 | 33.8 | 35.2 |
| Greek, typed without marks | 31.2 | 62.7 | 11.5 | 35.2 |
| English | 66.7 | 66.7 | 38.9 | 38.9 |
| Chinese, simplified | 66.8 | 66.8 | 36.4 | 36.4 |
| Japanese | 69.9 | 69.9 | 43.4 | 43.4 |
| Korean | 67.1 | 67.1 | 41.5 | 41.5 |
| Arabic | 60.6 | 60.6 | 36.3 | 36.3 |
| Hindi | 62.4 | 62.4 | 35.0 | 35.0 |

Among the other 41 languages, no number changed by more than 0.4 points. In 29 of the 52, every request of the parts `dev` and `test` gets the same five tools as before. [DESIGN.md](DESIGN.md#what-was-tried-and-left-out) has the other ways to cut Thai, Khmer and Burmese. Lao is cut like these, and is not in MASSIVE.

On the 22 sets above and below, 47 of 12,905 requests get another list than from 0.12.0, in the npm package. One of them, in `itc_all`, loses its tool from the first 5.

### Hindi in Latin letters, mixed with English

Many people write and dictate Hindi in Latin letters and mix it with English: "subah 7 baje ke liye alarm set kare" sets an alarm for 7 in the morning. [Hinglish-TOP](https://github.com/google-research-datasets/Hinglish-TOP-Dataset) (Apache-2.0) has requests to a voice assistant that native speakers wrote a second time in this way. As above, each of the 58 things that they ask for is a tool, its name says nothing, and five requests of the training part are its description. The requests are the 5,642 different ones of the test part that the training part does not have. All numbers are means of ten draws of the five, and a single draw is up to 5 points off.

| Tools described in | Requests in | Learned for each tool | Right tool in the first 5 | Right tool first |
|---|---|---:|---:|---:|
| English | English | 0 | 73.7 | 44.5 |
| Hinglish | Hinglish | 0 | 74.7 | 45.4 |
| English | Hinglish | 0 | 57.5 | 28.7 |
| English | Hinglish | up to 1 | 68.1 | 34.2 |
| English | Hinglish | up to 5 | 77.4 | 46.1 |
| English | Hinglish | up to 20 | 87.3 | 63.5 |

The English words in a request do the work, and nearly half of the words here are English ([paper](https://arxiv.org/abs/2211.07514), table 4). The 249 requests without any find their tool in 3.8% of the cases, and in 36.3% when each tool has learned up to one request.

Learning has a price here. For 13 of the 58 tools there was nothing to learn from. The 173 requests for these find their tool in 69.2% of the cases before the others learn, and in 42.6% after. With the same requests in English it is 75.7% and 68.3%.

Two kinds of words do this, and each is about half of it. `toolcue` does not know small Hindi words such as "hai" and "ko", so a tool that has learned 20 requests fits a little to everything. When the lessons leave out the 39 that the requests for a quarter of the tools have, it is 55.9% instead of 42.6%. And the tools with nothing to learn from share English words such as "reminder" with busier ones. When the lessons leave out all English words, it is 57.1%. But all 5,642 requests together then find their tool in 84.6% and 81.1% of the cases instead of 87.3%, so nothing is left out. What else was tried helps the rare tools at the cost of the others too ([numbers](DESIGN.md#what-was-tried-and-left-out)).

### The same requests in seven languages, for tools in English

[`translated.py`](../benchmark/translated.py) takes 39 requests that people made to real services, drawn by lot from the live part of BFCL, and their translations. Each needs one of the 1,277 functions of BFCL, which are described in English. [The translations](../benchmark/translated.json) are machine translations, and no native speaker has checked them.

**The function is in the first 5, % of the requests**

| Search | English | Arabic | Turkish | Chinese | Hindi | Hinglish | Arabic with English words |
|---|---:|---:|---:|---:|---:|---:|---:|
| toolcue | 79.5 | 10.3 | 23.1 | 17.9 | 12.8 | 76.9 | 82.1 |
| BM25 | 64.1 | 2.6 | 5.1 | 10.3 | 5.1 | 61.5 | 61.5 |
| bge-small-en-v1.5 | 79.5 | 2.6 | 10.3 | 17.9 | 10.3 | 66.7 | 69.2 |
| multilingual-e5-small | 66.7 | 35.9 | 38.5 | 43.6 | 43.6 | 43.6 | 56.4 |
| toolcue joined with multilingual-e5-small | 71.8 | 41.0 | 48.7 | 41.0 | 48.7 | 76.9 | 74.4 |
| toolcue, and Qwen3 0.6B writes the search | 79.5 | 48.7 | 25.6 | 41.0 | 43.6 | 76.9 | 74.4 |

One request is 2.6 points here, so only large differences count.

- **To mix languages does no harm.** People say "calendar", "flight" and "docker" in English anyway, and these words find the tool.
- **A request that is all in another language finds next to nothing by words**, because it shares none with the tools.
- **Let the model write the search.** Even a model of 0.6 billion parameters, on two processor cores, then finds as much as an embedding model for many languages. It has to translate, though: with Turkish, it mostly copied the words of the user. [Stronger models](#searches-that-a-model-wrote) get further.

<a id="pydantic-ai-and-fastmcp"></a>

## Python frameworks

Five frameworks can hide tools behind a search:

- Pydantic AI 2.84.0 leaves the search to the provider with OpenAI and Anthropic models. Otherwise, or with `strategy="keywords"`, it counts the words that request and tool share.
- FastMCP 4.2.11 has `BM25SearchTransform`.
- LangChain 1.7.1 has `ToolSearchMiddleware`, by default with `BM25ToolRetriever`.
- LiveKit Agents 1.9.7 has `ToolSearchToolset`, by default with `BM25SearchStrategy`. It passes on the names and descriptions of the parameters, but not their allowed values.
- Haystack 3.6.0 has `SearchableToolset`, which uses BM25 over name and description, and has no place for another search.

[`frameworks.py`](../benchmark/frameworks.py) runs their own code, and `toolcue` through its integrations. The last row holds for Pydantic AI, FastMCP and LangChain. The server is a prefix of the tool's name.

**Every needed tool in the first 5, % of requests**

| Search | ots_mcp_1k | livemcpbench | toolret_toolbench | toolret_apibank | toolret_toolink | toolret_gorilla | bfcl_live | seal_test | metatool_multi | Mean of the first 6 | Mean |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Pydantic AI, `keywords` | 8.0 | 1.1 | 0.9 | 32.7 | 18.1 | 8.2 | 35.2 | 13.5 | 1.4 | 11.5 | 13.2 |
| FastMCP, `BM25SearchTransform` | 44.5 | 14.9 | 23.5 | 38.6 | 34.0 | 23.8 | 70.2 | 45.9 | 6.6 | 29.9 | 33.6 |
| LangChain, `BM25ToolRetriever` | 38.5 | 13.8 | 25.9 | 40.6 | 25.4 | 24.2 | 68.5 | 50.2 | 12.1 | 28.1 | 33.2 |
| LiveKit Agents, `BM25SearchStrategy` | 40.5 | 12.8 | 20.8 | 38.6 | 32.8 | 21.6 | 71.9 | 45.3 | 5.4 | 27.9 | 32.2 |
| Haystack, `SearchableToolset` | 32.0 | 9.6 | 11.9 | 37.6 | 26.0 | 22.8 | 60.3 | 42.2 | 10.3 | 23.3 | 28.1 |
| LiveKit Agents with toolcue | 59.5 | 21.3 | 38.1 | 42.6 | 36.4 | 32.4 | 73.4 | 80.7 | 39.8 | 38.4 | 47.1 |
| The others with toolcue | 59.5 | 21.3 | 38.1 | 42.6 | 36.4 | 32.4 | 78.4 | 80.7 | 39.8 | 38.4 | 47.7 |

These searches are made for a few words chosen by a model, and here they get whole sentences. So the same again without filler words such as "the", "I" or "please":

| Search | ots_mcp_1k | livemcpbench | toolret_toolbench | toolret_apibank | toolret_toolink | toolret_gorilla | bfcl_live | seal_test | metatool_multi | Mean of the first 6 | Mean |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Pydantic AI, `keywords` | 40.0 | 7.4 | 9.8 | 38.6 | 24.7 | 19.2 | 51.5 | 32.3 | 4.8 | 23.3 | 25.4 |
| FastMCP, `BM25SearchTransform` | 56.0 | 18.1 | 29.8 | 38.6 | 34.0 | 25.0 | 69.7 | 47.7 | 14.3 | 33.6 | 37.0 |
| LangChain, `BM25ToolRetriever` | 58.0 | 17.0 | 32.5 | 40.6 | 26.4 | 26.6 | 66.3 | 52.4 | 27.2 | 33.5 | 38.6 |
| LiveKit Agents, `BM25SearchStrategy` | 56.0 | 17.0 | 30.0 | 38.6 | 32.8 | 24.2 | 71.1 | 48.2 | 15.7 | 33.1 | 37.1 |
| Haystack, `SearchableToolset` | 58.0 | 19.1 | 29.2 | 41.6 | 26.6 | 25.2 | 59.1 | 49.5 | 26.0 | 33.3 | 37.1 |
| LiveKit Agents with toolcue | 59.5 | 20.2 | 37.6 | 41.6 | 36.6 | 32.0 | 72.1 | 78.6 | 40.0 | 37.9 | 46.5 |
| The others with toolcue | 59.5 | 20.2 | 37.6 | 41.6 | 36.6 | 32.0 | 77.3 | 78.6 | 40.0 | 37.9 | 47.0 |

**Other languages**

| Search | acebench_zh | itc_zh | arabic_test |
|---|---:|---:|---:|
| Pydantic AI, `keywords` | 2.8 | 9.0 | 51.0 |
| FastMCP, `BM25SearchTransform` | 1.8 | 1.4 | 53.1 |
| LangChain, `BM25ToolRetriever` | 4.2 | 12.3 | 0.0 |
| LiveKit Agents, `BM25SearchStrategy` | 2.0 | 1.4 | 51.0 |
| Haystack, `SearchableToolset` | 87.6 | 77.7 | 46.9 |
| LiveKit Agents with toolcue | 92.4 | 74.4 | 83.7 |
| The others with toolcue | 96.8 | 74.4 | 83.7 |

Pydantic AI, FastMCP and LiveKit Agents split text at spaces and punctuation, so a Chinese sentence is one long word. LangChain reads only the letters A to Z and digits: nothing is left of an Arabic request, and of a Chinese one only the Latin words and numbers in it. Haystack knows Chinese, and is ahead of `toolcue` on `itc_zh`.

**Looking up the 525 tools of livemcpbench by name, %**

| Search | `calendar_create_event`, first | `calendar_create_event`, in 5 | `create_event`, first | `create_event`, in 5 | `create event`, first | `create event`, in 5 |
|---|---:|---:|---:|---:|---:|---:|
| Pydantic AI, `keywords` | 92.6 | 100.0 | 85.5 | 99.6 | 80.2 | 96.0 |
| FastMCP, `BM25SearchTransform` | 91.0 | 98.3 | 90.7 | 99.0 | 86.9 | 97.0 |
| LangChain, `BM25ToolRetriever` | 100.0 | 100.0 | 93.0 | 98.9 | 93.0 | 98.9 |
| LiveKit Agents, `BM25SearchStrategy` | 94.9 | 99.4 | 95.8 | 99.6 | 92.0 | 97.3 |
| Haystack, `SearchableToolset` | 99.8 | 100.0 | 18.3 | 21.1 | 93.9 | 99.2 |
| LiveKit Agents with toolcue | 100.0 | 100.0 | 95.4 | 100.0 | 95.4 | 100.0 |
| The others with toolcue | 100.0 | 100.0 | 95.4 | 100.0 | 95.4 | 100.0 |

When the model already writes words of the name, all of them find nearly every tool. With the full name, LangChain and `toolcue` always put it first.

The numbers say nothing about the search of OpenAI or Anthropic, which `frameworks.py` cannot run. The section [Against models](#against-models) has published results for both.

## TypeScript frameworks

Three frameworks and Pi, a coding agent:

- The AI SDK 7.1.20 has `toolSearch()`. A tool gets 2 points for each word of the request in its name and 1 for each in its description. Another search can take the place of this rule.
- Mastra 1.91.0 has `ToolSearchProcessor`, which uses BM25 and has no place for another search.
- Strands Agents 1.30.0 has `KeywordToolSearchStrategy`, which uses BM25 over name, server and description. A word of the name counts twice, and the beginning of a word is enough. Another search can take its place.
- Pi 1.11.0 has `tool_search`, which uses BM25 over name, server, description and parameters. Tools that contain more words of the request come before all others. An extension can take its place.

[`frameworks.mjs`](../benchmark/frameworks.mjs) runs their own code, and `toolcue` through its integrations. The AI SDK gives it the names and descriptions of the tools, and the other two also the parameters. The server is a prefix of the tool's name, and in Pi also a field of its own.

**Every needed tool in the first 5, % of requests**

| Search | ots_mcp_1k | livemcpbench | toolret_toolbench | toolret_apibank | toolret_toolink | toolret_gorilla | bfcl_live | seal_test | metatool_multi | Mean of the first 6 | Mean |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| AI SDK, `toolSearch()` | 17.5 | 4.3 | 2.1 | 36.6 | 12.5 | 13.0 | 46.3 | 27.8 | 12.7 | 14.3 | 19.2 |
| Mastra, `ToolSearchProcessor` | 49.0 | 17.0 | 28.6 | 39.6 | 26.8 | 25.2 | 59.3 | 50.6 | 22.9 | 31.0 | 35.4 |
| Strands Agents, `KeywordToolSearchStrategy` | 57.0 | 18.1 | 31.7 | 41.6 | 33.4 | 31.0 | 69.6 | 50.0 | 36.0 | 35.5 | 40.9 |
| Pi, `tool_search` | 18.0 | 11.7 | 2.3 | 40.6 | 21.7 | 24.6 | 73.1 | 38.7 | 16.5 | 19.8 | 27.5 |
| AI SDK with toolcue | 58.5 | 19.1 | 35.6 | 41.6 | 36.4 | 32.4 | 65.0 | 70.2 | 39.8 | 37.3 | 44.3 |
| Strands Agents with toolcue | 59.5 | 21.3 | 38.1 | 42.6 | 36.4 | 32.4 | 78.4 | 80.7 | 39.8 | 38.4 | 47.7 |
| Pi with toolcue | 59.5 | 19.1 | 37.5 | 42.6 | 36.4 | 32.4 | 78.3 | 80.7 | 39.8 | 37.9 | 47.4 |

Without filler words:

| Search | ots_mcp_1k | livemcpbench | toolret_toolbench | toolret_apibank | toolret_toolink | toolret_gorilla | bfcl_live | seal_test | metatool_multi | Mean of the first 6 | Mean |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| AI SDK, `toolSearch()` | 53.5 | 13.8 | 17.9 | 38.6 | 22.5 | 19.8 | 52.9 | 43.3 | 31.2 | 27.7 | 32.6 |
| Mastra, `ToolSearchProcessor` | 60.5 | 20.2 | 33.5 | 41.6 | 25.6 | 26.4 | 60.8 | 56.6 | 31.8 | 34.6 | 39.7 |
| Strands Agents, `KeywordToolSearchStrategy` | 57.5 | 17.0 | 31.8 | 41.6 | 33.8 | 30.6 | 68.3 | 50.9 | 36.4 | 35.4 | 40.9 |
| Pi, `tool_search` | 44.0 | 14.9 | 10.5 | 41.6 | 22.5 | 27.4 | 73.8 | 41.9 | 40.4 | 26.8 | 35.2 |
| AI SDK with toolcue | 59.5 | 18.1 | 35.1 | 41.6 | 36.6 | 32.0 | 64.2 | 69.3 | 40.0 | 37.2 | 44.1 |
| Strands Agents with toolcue | 59.5 | 20.2 | 37.6 | 41.6 | 36.6 | 32.0 | 77.3 | 78.6 | 40.0 | 37.9 | 47.0 |
| Pi with toolcue | 59.5 | 18.1 | 36.9 | 41.6 | 36.6 | 32.0 | 77.2 | 78.6 | 40.0 | 37.5 | 46.7 |

**Other languages**

| Search | acebench_zh | itc_zh | arabic_test |
|---|---:|---:|---:|
| AI SDK, `toolSearch()` | 1.0 | 0.9 | 51.0 |
| Mastra, `ToolSearchProcessor` | 0.6 | 0.0 | 46.9 |
| Strands Agents, `KeywordToolSearchStrategy` | 1.8 | 0.9 | 49.0 |
| Pi, `tool_search` | 91.8 | 71.6 | 51.0 |
| AI SDK with toolcue | 90.6 | 71.1 | 65.3 |
| Strands Agents with toolcue | 96.8 | 74.4 | 83.7 |
| Pi with toolcue | 96.2 | 73.9 | 83.7 |

The three frameworks split text at spaces and punctuation, so a Chinese sentence is one long word. Pi finds the words with `Intl.Segmenter`. In the AI SDK, the missing parameters cost `toolcue` most on the Arabic set, where many words of a request stand only there.

Without filler words, Mastra is slightly ahead of `toolcue` in the AI SDK on `ots_mcp_1k` and `livemcpbench`, level on `toolret_apibank` and behind on the other six. Strands Agents comes closest on English sentences: 35.5 against 38.4 on the first six sets. Pi is made for a few words, and finds much less with whole sentences.

<a id="what-pi-loads"></a>

**What Pi loads**

What a search finds stays in the context of Pi until the end of the session. When the model does not say how many tools it wants, Pi loads 8, and `toolcue` 5 and up to 3 [suppliers](#suppliers). This table counts all of them, and takes 4 characters of their definitions in JSON as one token:

| Search | ots_mcp_1k, every needed tool, % | Tokens | livemcpbench, every needed tool, % | Tokens |
|---|---:|---:|---:|---:|
| Pi, `tool_search` | 24.5 | 3,623 | 18.1 | 3,470 |
| Pi with toolcue | 61.0 | 743 | 21.3 | 1,147 |
| Pi, `tool_search`, without filler words | 51.5 | 2,158 | 20.2 | 2,495 |
| Pi with toolcue, without filler words | 61.0 | 744 | 20.2 | 1,109 |
| Pi, `tool_search`, [a model's searches](#searches-that-a-model-wrote) | 83.5 | 1,247 | 44.7 | 2,385 |
| Pi with toolcue, a model's searches | 82.5 | 715 | 51.1 | 1,049 |

These are the two sets with tools of MCP servers. A long definition contains more words of any request, so Pi often puts the longest ones first. With a model's searches, both find about as much, and `toolcue` adds half as many tokens. `livemcpbench` has only 94 requests: two points are two requests.

<a id="five-more"></a>

## Five more agents and libraries

- OpenCode has a search in its code mode (`@opencode/codemode` 2.6.7). It uses BM25 over namespace, name, description and parameters, with weights of its own that were chosen with queries of models. Short names get a little more.
- TanStack AI 1.16.0 can hide tools with `lazy: true`, and finds them by the number of equal words. Since 1.17.0 it ranks them [with BM25](https://github.com/TanStack/ai/pull/2671).
- LibreChat (`@librechat/agents` 4.2.41) uses BM25 over name and description. It loads a tool only when it covers enough of the words of the search. The rows without this cut show what the ranking alone finds.
- Qwen Code gives points for each word: 12 when a name ends with it, 6 when it is somewhere in the name, and 2 when it is in the description. Its rule is repeated from [`tool-search.ts`](https://github.com/QwenLM/qwen-code/blob/798adc2/packages/core/src/tools/tool-search.ts), `798adc2`.
- `pi-mcp-adapter` 7.0.1, which brings MCP to Pi, gives points by field, and drops tools that have less than 60% of the words of the search.

[`agents.mjs`](../benchmark/agents.mjs) runs them, and `toolcue` through its integration for TanStack AI.

**Every needed tool in the first 5, % of requests**

| Search | ots_mcp_1k | livemcpbench | toolret_toolbench | toolret_apibank | toolret_toolink | toolret_gorilla | bfcl_live | seal_test | metatool_multi | Mean of the first 6 | Mean |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| OpenCode, `search()` of its code mode | 47.0 | 12.8 | 27.9 | 38.6 | 34.2 | 28.2 | 63.4 | 35.0 | 15.1 | 31.5 | 33.6 |
| TanStack AI, `searchLazyTools()` | 11.5 | 5.3 | 1.1 | 37.6 | 23.3 | 12.8 | 47.9 | 27.7 | 1.8 | 15.3 | 18.8 |
| LibreChat, `performLocalSearch()` | 11.5 | 3.2 |  | 26.7 | 14.9 | 13.8 | 38.1 | 11.6 | 0.2 |  |  |
| LibreChat without its cut | 40.5 | 13.8 |  | 39.6 | 30.8 | 28.2 | 64.4 | 31.2 | 20.5 |  |  |
| Qwen Code, `tool_search` | 41.0 | 9.6 | 13.5 | 35.6 | 20.1 | 16.4 | 42.0 | 19.3 | 25.6 | 22.7 | 24.8 |
| Pi MCP adapter, `mcp({ search })` | 0.0 | 0.0 |  | 6.9 | 2.6 | 3.2 | 9.0 | 2.1 | 0.0 |  |  |
| TanStack AI with toolcue | 59.5 | 21.3 | 38.1 | 42.6 | 36.4 | 32.4 | 78.4 | 80.7 | 39.8 | 38.4 | 47.7 |

Without filler words:

| Search | ots_mcp_1k | livemcpbench | toolret_toolbench | toolret_apibank | toolret_toolink | toolret_gorilla | bfcl_live | seal_test | metatool_multi | Mean of the first 6 | Mean |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| OpenCode, `search()` of its code mode | 59.0 | 16.0 | 33.5 | 41.6 | 34.2 | 31.4 | 62.2 | 40.4 | 36.2 | 35.9 | 39.4 |
| TanStack AI, `searchLazyTools()` | 40.5 | 7.4 | 10.2 | 41.6 | 24.7 | 19.4 | 52.8 | 33.6 | 8.0 | 24.0 | 26.5 |
| LibreChat, `performLocalSearch()` | 13.0 | 3.2 |  | 28.7 | 15.5 | 14.8 | 37.5 | 11.8 | 0.4 |  |  |
| LibreChat without its cut | 57.0 | 16.0 |  | 41.6 | 31.6 | 28.2 | 67.4 | 37.0 | 28.0 |  |  |
| Qwen Code, `tool_search` | 42.5 | 11.7 | 15.2 | 34.7 | 21.7 | 21.6 | 44.0 | 24.3 | 32.8 | 24.6 | 27.6 |
| Pi MCP adapter, `mcp({ search })` | 0.0 | 1.1 |  | 15.8 | 3.0 | 2.8 | 8.7 | 3.1 | 0.0 |  |  |
| TanStack AI with toolcue | 59.5 | 20.2 | 37.6 | 41.6 | 36.6 | 32.0 | 77.3 | 78.6 | 40.0 | 37.9 | 47.0 |

**Other languages**

| Search | acebench_zh | itc_zh | arabic_test |
|---|---:|---:|---:|
| OpenCode, `search()` of its code mode | 86.8 | 73.0 | 46.9 |
| TanStack AI, `searchLazyTools()` | 1.0 | 0.9 | 51.0 |
| LibreChat, `performLocalSearch()` | 1.2 | 9.5 | 2.0 |
| LibreChat without its cut | 2.0 | 9.0 | 2.0 |
| Qwen Code, `tool_search` | 0.4 | 0.0 | 49.0 |
| Pi MCP adapter, `mcp({ search })` | 0.2 | 0.0 | 0.0 |
| TanStack AI with toolcue | 96.8 | 74.4 | 83.7 |

LibreChat and the adapter for Pi go through all tools for each search. With the 14,059 tools and 1,099 requests of `toolret_toolbench` that takes hours, so these cells are empty. OpenCode reads Chinese by single characters.

<a id="searches-that-a-model-wrote"></a>

## Searches that a model wrote

In an agent, the model reads the request of the user and writes the search. Two tests of that.

### A recorded agent

[LiveMCPBench](https://github.com/icip-cas/LiveMCPBench) has published every step of an agent with Claude Sonnet 4. For its 525 tools, the agent had a search with an embedding model: Qwen3-Embedding-0.6B finds the closest servers, then their closest tools, and three of them go to the agent. The agent was asked to write "server: ..., tool: ...", for example "location or mapping service, find meeting point between multiple addresses". `prepare.py` takes the 277 searches out of this run, and here every search gets the same words.

**Searches that found a tool which the task needs, %**

| Search | First search of 93 tasks: in the first place | In the first 3 | All 277 searches: in the first place | In the first 3 |
|---|---:|---:|---:|---:|
| **Its own, with an embedding model** | 41.9 | 59.1 | 34.7 | 46.6 |
| zeroclaw | 26.9 | 44.1 | 18.4 | 31.8 |
| rig | 35.5 | 53.8 | 29.6 | 45.1 |
| Codex, MCP tools | 44.1 | 62.4 | 33.9 | 54.2 |
| Codex, function tools | 45.2 | 66.7 | 36.1 | 54.5 |
| Ratel (BM25) | 38.7 | 59.1 | 29.2 | 50.5 |
| Pydantic AI, `keywords` | 20.4 | 34.4 | 13.7 | 23.5 |
| FastMCP | 48.4 | 68.8 | 36.8 | 54.2 |
| LangChain | 44.1 | 68.8 | 33.2 | 56.3 |
| LiveKit Agents | 47.3 | 67.7 | 36.1 | 52.7 |
| Haystack | 43.0 | 61.3 | 31.8 | 52.3 |
| AI SDK | 37.6 | 53.8 | 33.2 | 48.7 |
| Mastra | 46.2 | 62.4 | 35.4 | 58.1 |
| Strands Agents | 49.5 | 64.5 | 38.3 | 56.7 |
| Pi | 36.6 | 58.1 | 30.0 | 48.4 |
| OpenCode | 49.5 | 66.7 | 41.2 | 56.3 |
| TanStack AI | 25.8 | 48.4 | 18.4 | 34.7 |
| LibreChat | 38.7 | 41.9 | 30.3 | 38.6 |
| Qwen Code | 35.5 | 60.2 | 35.7 | 52.7 |
| MCP adapter for Pi | 12.9 | 12.9 | 12.6 | 13.4 |
| **toolcue** | 43.0 | 71.0 | 37.9 | 59.6 |
| *all-MiniLM-L6-v2*, all tools at once | 48.4 | 68.8 | 41.2 | 58.8 |
| *bge-small-en-v1.5*, all tools at once | 52.7 | 73.1 | 46.2 | 61.7 |
| *multilingual-e5-small*, all tools at once | 51.6 | 76.3 | 41.9 | 59.2 |

The first search of a task is the fair comparison. What comes later depends on what the agent's own search had shown: it searched again where that had failed. Among the three tools of the first search, `toolcue` is ahead of the embedding model by 11.8 points (95% interval +1.1 to +21.5), and in the first place the two are level.

Ten of the 19 other word searches are ahead of the embedding model as well. So this says something about agents more than about `toolcue`: the model already writes the words that tools use.

But this embedding model had to find the server first, and that costs it more than the meaning of words brings. The last three rows show what much smaller models find when they search all tools at once: they are level with `toolcue` in the first 3, and ahead in the first place. The last one changes a little [from run to run](TOOL-SEARCHES.md#words-or-meaning): measured again, it reached 72 on average in the first 3, and not 76.3. The needed tools come from the annotators of LiveMCPBench, and others may do as well.

### The same requests, in the words of a user and of a model

Three models were told [`HOW_TO_SEARCH`](../README.md#tell-the-model-how-to-search) and wrote their searches for 397 requests, a line for each tool. When a user wants to know "what the weather will be like in London tomorrow" and then "some nearby restaurants around our meeting location", the lines of Claude Opus 5.6 are "weather forecast for a city tomorrow" and "find restaurants nearby, places around an address, nearby search".

They are in [`searches.json`](../benchmark/searches.json) for Claude Opus 5.6, and for the two others in [`searches-claude-sonnet-5-6.json`](../benchmark/searches-claude-sonnet-5-6.json) and [`searches-claude-haiku-5-5.json`](../benchmark/searches-claude-haiku-5-5.json): for all requests of two sets with MCP tools, and for all 103 of `itc_all` that are in another script than the tool they need, most of them in Hindi, Chinese, Arabic or Japanese, for tools described in English.

**Every needed tool in the first 5, % of requests: the request itself → what the models searched for, mean of the three**

| Search | ots_mcp_1k | livemcpbench | itc_all, other script | Mean of the last ones |
|---|---:|---:|---:|---:|
| zeroclaw | 6.5 → 57.7 | 4.3 → 20.9 | 4.9 → 45.3 | 41.3 |
| rig | 17.5 → 72.2 | 6.4 → 33.0 | 5.8 → 39.2 | 48.1 |
| Codex, MCP tools | 55.0 → 68.7 | 17.0 → 33.0 | 5.8 → 59.2 | 53.6 |
| Codex, function tools | 57.0 → 76.2 | 17.0 → 33.7 | 6.1 → 64.4 | 58.1 |
| Ratel (BM25) | 47.0 → 76.0 | 18.1 → 35.5 | 6.8 → 66.0 | 59.2 |
| Pydantic AI, `keywords` | 8.0 → 64.8 | 1.1 → 23.8 | 6.8 → 49.2 | 45.9 |
| FastMCP | 44.5 → 78.0 | 14.9 → 31.9 | 7.8 → 61.5 | 57.1 |
| LangChain | 38.5 → 77.7 | 13.8 → 32.6 | 4.9 → 59.9 | 56.7 |
| LiveKit Agents | 40.5 → 78.2 | 12.8 → 31.2 | 6.8 → 62.5 | 57.3 |
| Haystack | 32.0 → 75.0 | 9.6 → 33.3 | 5.8 → 62.1 | 56.8 |
| AI SDK | 17.5 → 65.7 | 4.3 → 28.7 | 8.7 → 43.4 | 45.9 |
| Mastra | 49.0 → 77.0 | 17.0 → 33.3 | 8.7 → 36.2 | 48.9 |
| Strands Agents | 57.0 → 79.0 | 18.1 → 37.2 | 5.8 → 63.1 | 59.8 |
| Pi | 18.0 → 76.5 | 11.7 → 34.8 | 5.8 → 61.5 | 57.6 |
| OpenCode | 47.0 → 80.7 | 12.8 → 38.3 | 7.8 → 65.0 | 61.3 |
| TanStack AI | 11.5 → 67.5 | 5.3 → 25.5 | 6.8 → 49.8 | 47.6 |
| LibreChat | 11.5 → 72.8 | 3.2 → 30.1 | 4.9 → 57.6 | 53.5 |
| Qwen Code | 41.0 → 67.3 | 9.6 → 28.4 | 5.8 → 39.5 | 45.1 |
| MCP adapter for Pi | 0.0 → 39.7 | 0.0 → 11.0 | 0.0 → 18.1 | 22.9 |
| **toolcue** | 59.5 → 78.8 | 18.1 → 41.8 | 8.7 → 65.7 | 62.1 |
| *all-MiniLM-L6-v2* | 71.5 → 84.2 | 20.2 → 40.1 | 1.9 → 62.5 | 62.2 |
| *bge-small-en-v1.5* | 65.0 → 84.2 | 16.0 → 36.2 | 6.8 → 63.8 | 61.4 |
| *multilingual-e5-small* | 45.0 → 84.5 | 12.8 → 35.5 | 24.3 → 63.8 | 61.2 |
| *all-MiniLM-L6-v2* and toolcue | 69.5 → 84.7 | 20.2 → 41.8 | 6.8 → 68.3 | 64.9 |
| *bge-small-en-v1.5* and toolcue | 68.0 → 85.3 | 21.3 → 41.8 | 8.7 → 67.3 | 64.8 |
| *multilingual-e5-small* and toolcue | 66.0 → 86.3 | 18.1 → 36.9 | 28.2 → 69.9 | 64.4 |

**nDCG@10**, with the searches of Claude Opus 5.6

| Search | ots_mcp_1k | livemcpbench | itc_all, other script |
|---|---:|---:|---:|
| zeroclaw | 9.4 → 62.7 | 8.8 → 43.8 | 4.3 → 43.4 |
| rig | 23.1 → 78.1 | 17.9 → 58.4 | 4.8 → 36.9 |
| Codex, MCP tools | 54.8 → 74.7 | 35.0 → 57.2 | 6.3 → 56.2 |
| Codex, function tools | 58.5 → 83.1 | 32.6 → 56.1 | 7.3 → 62.3 |
| Ratel (BM25) | 51.1 → 83.6 | 35.4 → 56.4 | 7.8 → 64.0 |
| **toolcue** | 63.1 → 84.4 | 38.2 → 64.8 | 9.6 → 66.1 |

`toolcue` gets all lines in one call. For the others, each line is a search of its own and the results take turns, because that is better for most of them.

What the model writes counts for more than which search reads it. With good words, the better searches are close to each other. On the mean of the three sets, OpenCode, Strands Agents and the small embedding models are level with `toolcue`, and all others are behind by 3 points or more. For Ratel, FastMCP and Codex with function tools, that [can be chance](TOOL-SEARCHES.md#all-of-them). But the kinds of tasks differ. Where one or two tools are enough (`ots_mcp_1k`), the embedding models are ahead of all word searches. Where a task needs several (`livemcpbench`), `toolcue` is ahead of most. [`intervals.py`](../benchmark/intervals.py) prints the 95% intervals, and [TOOL-SEARCHES.md](TOOL-SEARCHES.md) has the ones that matter.

**Who wrote these searches.** Claude Opus 5.6 wrote its own in one session of the work on `toolcue`, and so not as an independent party, from the requests alone. It had nearly the text of `HOW_TO_SEARCH`. It did not look at the tools, but had seen a few of their names in earlier work, and it changed no search because of a result.

Claude Sonnet 5.6 and Claude Haiku 5.5 had no part in the library. They wrote searches for the same requests, each of them in two sessions. They were told the text of `HOW_TO_SEARCH`, and saw the requests, but neither the tools nor the searches of another model. Every needed tool in the first 5, % of requests, with `toolcue`, and in brackets with the best of zeroclaw, rig and Codex:

| Who wrote the searches | ots_mcp_1k | livemcpbench | itc_all, other script |
|---|---:|---:|---:|
| Nobody, the request itself | 59.5 (57.0) | 18.1 (17.0) | 8.7 (5.8) |
| Claude Opus 5.6 | 82.0 (81.5) | 48.9 (39.4) | 70.9 (69.9) |
| Claude Sonnet 5.6, first session | 77.0 (75.5) | 37.2 (34.0) | 63.6 (58.7) \* |
| Claude Sonnet 5.6, second session | 83.0 (79.5) | 45.7 (36.2) | 70.9 (68.0) |
| Claude Haiku 5.5, first session | 74.0 (73.0) | 30.9 (30.9) | 54.5 (50.4) \* |
| Claude Haiku 5.5, second session | 71.5 (67.5) | 30.9 (26.6) | 55.3 (57.3) |

\* With 18 more requests, [see below](#small-open-models).

The gain is there with each of these three, and its size depends on the model: with Claude Haiku 5.5, the smallest of them, tasks for several tools gain 13 points instead of 31. Two sessions of the same model differ by up to 8.5 points, so read these numbers as a range. The tables above use the second sessions. Their searches are in [`searches-claude-sonnet-5-6.json`](../benchmark/searches-claude-sonnet-5-6.json) and [`searches-claude-haiku-5-5.json`](../benchmark/searches-claude-haiku-5-5.json), those of the first ones were not kept. To measure any search with them, run `prepare.py` with `TOOLCUE_SEARCHES=benchmark/searches-claude-haiku-5-5.json`, and then the others with `agent`.

`agent.py` finds out for the model that you use, with one call for each request, by an API key or with a local model in Ollama:

```sh
ANTHROPIC_API_KEY=... python3 benchmark/agent.py claude-haiku-5-5
python3 benchmark/agent.py qwen3:8b --url http://localhost:11434/v1
```

The model is asked as in an agent: it gets the request and one tool. `--plain` leaves out the text, to see what that is worth.

### Small open models

`agent.py` also asked models that run on a normal computer, in Ollama and without a key: Qwen2.5 3B, twice, and Gemma 4 E4B, once and without thinking. Every needed tool in the first 5, % of requests:

| | ots_mcp_1k | livemcpbench | itc_all, other script |
|---|---:|---:|---:|
| The request itself | 59.5 | 18.1 | 19.0 |
| Searches of Qwen2.5 3B, two runs | 39.0, 45.0 | 14.9, 9.6 | 24.0, 26.4 |
| The second run and the request in one call | 64.0 | 20.2 | 38.8 |
| Searches of Gemma 4 E4B | 39.3 \* | 10.6 | 14.9 |
| The same and the request in one call | 63.3 \* | 19.1 | 24.8 |

\* The first 150 of the 200 requests. The request itself finds 60.0% there.

These runs are from before 0.6.0. Until then, the last column had 18 more requests, which are in Chinese like their tools and only have more Latin letters, for example in a web address. They make the request itself look better: without them it finds 8.7%, and not 19.0%.

They write one search where the task needs several, or words that are too general, such as "tool to handle document operations" for replacing a word in a Word file. For 94 and 90 of the 415 requests Qwen searched for nothing, and for 82 of 365 Gemma. The text is not the reason: with `--plain`, Qwen reaches 43.0, 11.7 and 27.3. Qwen2.5 7B, on the first 70 requests of each set, shows no clear gain either (52.9 against 57.1, 11.4 against 14.3, 28.6 against 24.3).

So measure a small model before you rely on its searches, and give `search_all` the request as one more search. With a strong model, leave the request out: the 82.0 of Claude Opus 5.6 would become 78.0, and the 48.9 would become 44.7.

### The language of the user

Until 0.5.0, `HOW_TO_SEARCH` asked for English words only, and Claude Sonnet 5.6 searches in English by itself, also when the user writes Chinese. That finds tools with English names, whatever language describes them, but hardly any with a Chinese name. Since 0.5.1 the text also says: "If the user writes in another language, add a few words in it." A search then looks like "anime airing today, daily anime schedule, 今日番剧".

One session of each model for each text, from the requests alone. Every needed tool in the first 5, % of requests:

| Requests of `itc_all`, 3,757 tools | The request itself | Sonnet 5.6, English only | with the sentence | Haiku 5.5, English only | with the sentence |
|---|---:|---:|---:|---:|---:|
| 155 in Chinese, for tools in Chinese | 75.5 | 5.2 | **69.7** | 3.9 | **59.4** |
| 103 in another script than their tool | 8.7 | 70.9 | 68.0 | 58.3 | 58.3 |

The 155 are every second one of the requests of the test part that are in Chinese like their tools. The 103 are those of the tables above.

Requests in English should stay as they were. That was measured with a longer form of the sentence. On `ots_mcp_1k`, Claude Sonnet 5.6 reaches 83.0% with it, and 77.0% and 83.0% in two sessions without. On `livemcpbench` it was 38.3%, 42.6% and 36.2% in three sessions with it, and 37.2%, 45.7%, 43.6% and 37.2% in four without, so a loss of a few points cannot be ruled out. All other numbers here are from searches without the sentence.

## Tuning data

**Every needed tool in the first 5, % of requests**

| Method | bfcl_written | seal_dev | metatool_single | toolret_apigen | Mean |
|---|---:|---:|---:|---:|---:|
| zeroclaw | 46.3 | 13.3 | 26.8 | 39.2 | 31.4 |
| rig | 55.5 | 16.0 | 23.8 | 32.3 | 31.9 |
| Codex, MCP tools | 76.3 | 46.3 | 61.1 | 74.0 | 64.4 |
| Codex, function tools | 83.9 | 61.1 | 61.1 | 76.6 | 70.7 |
| Ratel (BM25) | 84.4 | 65.3 | 63.0 | 74.2 | 71.7 |
| toolcue | 90.2 | 87.0 | 61.8 | 81.0 | 80.0 |

**nDCG@10**

| Method | bfcl_written | seal_dev | metatool_single | toolret_apigen | Mean |
|---|---:|---:|---:|---:|---:|
| zeroclaw | 44.2 | 22.2 | 23.0 | 41.8 | 32.8 |
| rig | 51.8 | 22.6 | 20.7 | 33.3 | 32.1 |
| Codex, MCP tools | 75.6 | 79.1 | 53.8 | 74.7 | 70.8 |
| Codex, function tools | 82.2 | 87.3 | 53.6 | 78.5 | 75.4 |
| Ratel (BM25) | 82.0 | 89.6 | 55.4 | 77.3 | 76.1 |
| toolcue | 86.6 | 95.5 | 56.2 | 81.6 | 80.0 |

**A needed tool in first place, % of requests**

| Method | bfcl_written | seal_dev | metatool_single | toolret_apigen | Mean |
|---|---:|---:|---:|---:|---:|
| zeroclaw | 34.9 | 21.6 | 12.8 | 35.4 | 26.2 |
| rig | 39.6 | 20.3 | 11.8 | 25.0 | 24.2 |
| Codex, MCP tools | 65.0 | 84.0 | 40.8 | 66.9 | 64.2 |
| Codex, function tools | 72.6 | 93.3 | 40.6 | 71.8 | 69.6 |
| Ratel (BM25) | 71.2 | 94.1 | 42.3 | 70.6 | 69.6 |
| toolcue | 77.5 | 96.6 | 44.4 | 74.6 | 73.3 |

## Looking a tool up by its name

The tool is the first result, % of the 525 tools of livemcpbench.

| Method | `create_event` | `calendar__create_event` | `mcp__calendar__create_event` | `create event` | `createEvent` |
|---|---:|---:|---:|---:|---:|
| zeroclaw | 94.3 | 99.8 | 0.8 | 80.8 | 8.8 |
| rig | 97.1 | 98.9 | 98.7 | 96.4 | 9.5 |
| Codex, MCP tools | 99.0 | 18.3 | 19.4 | 71.2 | 10.1 |
| Codex, function tools | 97.1 | 16.8 | 14.1 | 87.2 | 9.7 |
| Ratel (BM25) | 94.7 | 15.2 | 12.8 | 88.4 | 9.1 |
| toolcue | 99.8 | 100.0 | 100.0 | 99.8 | 99.8 |

## Against models

[OpenToolSearch](https://github.com/ai3inc/opentoolsearch) publishes the raw results of many systems on its set `ots_mcp_1k`: 1,000 real MCP tools and 200 requests. Scored with the same code:

| System | nDCG@10 | Every tool in the first 5 | First place |
|---|---:|---:|---:|
| Gemini tool search, gemini-4-hydrogen | 88.3 | 91.0 | 82.5 |
| OpenAI tool search, gpt-6-luna | 88.2 | 84.0 | 88.0 |
| Qwen3-Embedding-0.6B | 83.6 | 76.0 | 80.5 |
| **toolcue**, with [searches that a model wrote](#searches-that-a-model-wrote) | 84.4 | 82.0 | 75.0 |
| **toolcue**, with the requests as they are | 63.1 | 59.5 | 54.0 |
| Claude tool search (BM25), Opus 5.5 at maximum effort | 61.8 | 53.0 | 60.5 |
| Claude tool search (BM25), Haiku 5.5 | 57.1 | 51.0 | 54.0 |

An embedding model is clearly better at a person's own sentences, and the embedding model here got these. With searches that a model wrote, [three smaller ones](#searches-that-a-model-wrote) gain as well, and get every needed tool into the first 5 for 84% of these requests. Behind the tool searches of Gemini, OpenAI and Claude stands a model that writes the query, so those rows compare whole systems and not ranking rules. The set was made by the authors of an embedding model, from data close to its training data, as they say themselves.

## Suppliers

`Index::suppliers` proposes tools that give what the found tools need, such as `list_channels` for the `channel_id` of `send_message`. Does that complete more requests, and how often is a proposal right?

### On requests

[`suppliers.py`](../benchmark/suppliers.py) searches for 5 tools and adds up to 3 suppliers. A longer list finds more by itself, so the table also has a plain search as many tools: for a mean of 6.2 tools, it takes a fifth of the way from the first 6 to the first 7. The difference between the two comes with its 95% interval.

**Every needed tool found, % of requests**

| Dataset | Tools | Requests | First 5 | First 5 and suppliers | Tools shown, mean | Plain search, as many | Difference |
|---|---:|---:|---:|---:|---:|---:|---:|
| WorkBench | 804 | 568 | 46.7 | 65.1 | 6.2 | 51.6 | +13.5 (+10.3 to +16.8) |
| WorkBench, only with an id | 804 | 320 | 24.4 | 57.2 | 6.6 | 32.5 | +24.7 (+19.8 to +29.9) |
| TMDB | 777 | 100 | 21.0 | 37.0 | 5.7 | 22.4 | +14.6 (+7.6 to +22.3) |
| Spotify | 777 | 57 | 24.6 | 33.3 | 6.2 | 28.7 | +4.6 (-2.8 to +12.3) |
| tau2, airline | 777 | 42 | 19.0 | 45.2 | 7.7 | 21.4 | +23.8 (+9.5 to +38.1) |
| tau2, shop | 777 | 111 | 32.4 | 37.8 | 7.9 | 38.7 | -0.9 (-7.2 to +5.5) |
| BFCL, turns | 777 | 731 | 56.1 | 56.4 | 6.3 | 59.0 | -2.6 (-3.8 to -1.5) |
| LiveMCPBench | 777 | 94 | 18.1 | 20.2 | 5.7 | 18.8 | +1.4 (-1.4 to +5.3) |
| MCPVerse | 777 | 65 | 41.5 | 47.7 | 5.9 | 45.6 | +2.1 (-5.2 to +9.6) |
| UltraTool | 436 | 1000 | 45.8 | 55.0 | 6.3 | 52.6 | +2.4 (+0.2 to +4.7) |
| OTS-MCP-1k | 1000 | 200 | 59.5 | 61.0 | 5.6 | 62.1 | -1.1 (-3.2 to +1.1) |

The gain is clear where an agent must look something up first: in the office of WorkBench, with the airline and with TMDB. UltraTool gains a little. On the turns of BFCL, suppliers are worse than a longer list, because these requests already name the files, tickets and messages. The other five sets are too small to tell.

| Dataset | Source | What is needed |
|---|---|---|
| WorkBench | [WorkBench](https://github.com/olly-styles/WorkBench), MIT | The calls of the reference solution. For a call with an id, we added the search tool that finds this id, since nobody knows an 8-digit number |
| TMDB, Spotify | [RestBench](https://github.com/Yifan-Song793/RestGPT), MIT | The paths of the reference solution. Each operation of the OpenAPI file is a tool |
| tau2, airline and shop | [tau2-bench](https://github.com/sierra-research/tau2-bench), MIT | The actions of the reference solution. The request is the customer's reason for the call |
| BFCL, turns | gorilla, Apache-2.0 | The calls of each turn in the multi-turn part |
| MCPVerse | [MCPVerse](https://github.com/hailsham/mcpverse), Apache-2.0 | The tools of its tasks, where LiveMCPBench has them all |
| UltraTool | [UltraTool](https://github.com/JoeYing1019/UltraTool), Apache-2.0 | The tools of the plan. The schemas do not say what is required, so everything counts as required |

All but UltraTool and OTS-MCP-1k share one catalog: the 525 tools of LiveMCPBench and those of the five APIs, and for WorkBench its own 27 as well. TMDB, Spotify, tau2, BFCL and UltraTool also describe what a tool returns, as few MCP servers do. Without that, the airline falls from 45.2% to 19.0% and the shop from 37.8% to 32.4%, and the others stay the same or lose less than a point.

**The rules were written with these requests at hand**, so expect less on other ones. WorkBench is the best example: at first nothing was found there, because its tools mark no parameter as required, and then a rule for such tools was added.

### On servers

So we also asked how often a proposal is right for the tools of real MCP servers. For each server, the tools that give a parameter were written down before the rules ran on it for the first time. These labels are in [`suppliers.json`](../benchmark/suppliers.json). The AI agent that wrote the rules also wrote the labels, by reading the definitions, and no person checked them.

There were four rounds. After each of them, the rules were repaired where they had failed:

| Round | Servers | Tools | Right, % of the proposals | Found, % of what is needed |
|---|---:|---:|---:|---:|
| 1, among them Jira with Confluence, Google Workspace and Slack | 13 | 282 | 56 | 42 |
| 2, among them Asana, Trello, Azure DevOps and Grafana | 9 | 382 | 79 | 68 |
| 3, Airtable to ElastiCache below | 10 | 821 | 94 | 84 |
| 4, Razorpay to Discord below | 8 | 539 | 89 | 68 |

Rounds 3 and 4 together, 92% of the proposals were right and 78% of what the tools need was found. This is what to expect for a server that the rules have not seen. In the next table, the first run is on the left. On the right is the version in this repository, whose rules were repaired with these servers:

| Server | Tools | First run: right | Wrong | Missing | Now: right | Wrong | Missing |
|---|---:|---:|---:|---:|---:|---:|---:|
| [Airtable](https://github.com/domdomegg/airtable-mcp-server/tree/b18b4ef97482a0777d7b3fc626dd5f631fe07cfa) | 16 | 29 | 1 | 2 | 29 | 1 | 2 |
| [Linear](https://github.com/tacticlaunch/mcp-linear/tree/2f1d1803e3dfb1eb891278439b776ae62ad7d6a3) | 164 | 142 | 13 | 0 | 144 | 8 | 0 |
| [GitLab](https://github.com/zereight/gitlab-mcp/tree/06c0225b175ee6653a3dc166b5d6bd71c89a3e7f) | 282 | 339 | 5 | 73 | 405 | 6 | 6 |
| [Terraform](https://github.com/hashicorp/terraform-mcp-server/tree/5eceab4197f1baa9c3fecfbeb28c843d298c9c8d) | 69 | 67 | 4 | 6 | 67 | 4 | 6 |
| [Telegram](https://github.com/chigwell/telegram-mcp/tree/1f9f7e43ab73e4a2676b9ebabb1c7cbd3c773707) | 182 | 157 | 21 | 5 | 173 | 6 | 4 |
| [WhatsApp](https://github.com/lharries/whatsapp-mcp/tree/7d6a06dcdce1f01dfb24f60e1030d5efba9f3b88) | 12 | 2 | 0 | 4 | 5 | 0 | 1 |
| [Chroma](https://github.com/chroma-core/chroma-mcp/tree/98ff67589bdcc31b730a5415ff9529433f949077) | 13 | 13 | 1 | 0 | 13 | 0 | 0 |
| [AWS IAM](https://github.com/awslabs/mcp/tree/5ec2f2da85e57fd1c1a59f7cdff63028bd965caa) | 29 | 29 | 4 | 1 | 29 | 4 | 1 |
| [AWS CloudWatch](https://github.com/awslabs/mcp/tree/5ec2f2da85e57fd1c1a59f7cdff63028bd965caa) | 16 | 3 | 0 | 2 | 5 | 0 | 0 |
| [AWS ElastiCache](https://github.com/awslabs/mcp/tree/5ec2f2da85e57fd1c1a59f7cdff63028bd965caa) | 38 | 14 | 0 | 4 | 17 | 0 | 1 |
| [Razorpay](https://github.com/razorpay/razorpay-mcp-server/tree/fdceb9acc88765b910e2ad13c4116ec6f41ab17a) | 43 | 28 | 0 | 0 | 28 | 0 | 0 |
| [Buildkite](https://github.com/buildkite/buildkite-mcp-server/tree/0a59c8900c9703666b9e259d44753fcd8d36885a) | 96 | 139 | 1 | 89 | 229 | 1 | 0 |
| [PagerDuty](https://github.com/PagerDuty/pagerduty-mcp-server/tree/dcfbdb82e1a63584bf5c37b43007561498b06dc7) | 103 | 93 | 2 | 0 | 93 | 3 | 0 |
| [Box](https://github.com/box-community/mcp-server-box/tree/9452db09218fdaba46e5ed6ca2ebf0a72419c076) | 117 | 49 | 52 | 15 | 94 | 21 | 2 |
| [Contentful](https://github.com/ivo-toby/contentful-mcp/tree/3f9069518471efc9fb3e00ffe68911e57aaaeeb1) | 40 | 106 | 0 | 1 | 106 | 0 | 1 |
| [Figma](https://github.com/grab/cursor-talk-to-figma-mcp/tree/ddd90f3a6d454ea0b2fc29f1b084f50fd062b880) | 44 | 1 | 0 | 31 | 1 | 0 | 31 |
| [Shopify](https://github.com/GeLi2001/shopify-mcp/tree/c90faaf434023bd22c1beb6bd59ff735bca18fac) | 44 | 24 | 1 | 5 | 25 | 1 | 4 |
| [Discord](https://github.com/barryyip0625/mcp-discord/tree/211b30382adb664c0ef387330ac5fc06e962c94d) | 52 | 42 | 4 | 22 | 66 | 0 | 2 |
| All | 1,360 | 1,277 | 109 | 260 | 1,529 | 55 | 61 |

A parameter is right when the tool that is proposed first for it is one of those written down, wrong when it is another one, or none was needed, and missing when nothing was proposed. "Found" is the share of the right ones among all three.

One parameter of one tool counts once, so a parameter that a hundred tools share weighs a lot. If every parameter of a server counts once instead, the first runs of rounds 3 and 4 were right in 88% and found 77%.

Where it fails:

- **Another word for the same thing.** For Telegram, a group is a chat, so nothing is proposed for a `group_id`. Only a few such words are known: a member, a participant and an assignee are users.
- **Ids that no name mentions.** In Figma, the ids of nodes come from `get_selection` and `get_document_info`. Neither the names nor the schemas say so.
- **A search that does not find everything.** If nothing else fits an id, the search of the server is proposed. The one of Box finds files and folders, but no tasks.

Three repairs made most of the difference: names that end in `_tool`, as all of Box do, those words for a user, and names without a verb such as `user_token_organization`, which 89 tools of Buildkite need. Such a name is now read together with the first word of its description.

To check a server, save its answer to `tools/list` and run

```sh
python3 suppliers.py judge box tools.json
```

### What a proposal costs

A supplier is one more definition in the context, on average 0.6 to 2.9 per search above. Finding the suppliers of 5 hits takes 3 to 16 microseconds on the tools of MCP servers. In a set of 573 tools without any server, it takes 124. The first call for a server also reads what its tools give and need, in 7 to 9 microseconds for each of them.

## Tools that a user may not use

An index often has tools that only some users may use. [`allowed.py`](../benchmark/allowed.py) gives each request a user of its own, who may use the tools that it needs and a part of all others, drawn by lot. There are three ways to search for such a user: take the forbidden tools out of the five results, leave them out before the results are counted, as `allowed` in Python and TypeScript and `search_where` in Rust do, or keep an index for each user.

**Every needed tool in the first 5, % of requests, for users who may use a tenth of the others**

| Search | Taken out of the results | `allowed` | An index of their own | Other first five |
|---|---:|---:|---:|---:|
| BFCL, tuning | 91.2 | 97.8 | 98.0 | 52.2 |
| Seal-Tools, tuning | 86.5 | 94.8 | 94.2 | 46.5 |
| MetaTool, tuning | 56.8 | 74.5 | 74.2 | 24.5 |
| Arabic, tuning | 90.4 | 91.1 | 91.1 | 2.1 |
| OTS-MCP-1k, a model's searches | 82.0 | 90.5 | 88.0 | 53.0 |
| LiveMCPBench, a model's searches | 48.9 | 55.3 | 54.3 | 71.3 |
| ITC, a model's searches | 70.9 | 85.4 | 85.4 | 53.4 |
| BFCL live | 82.2 | 94.2 | 93.8 | 47.5 |
| MetaTool, two tools | 40.5 | 70.5 | 70.2 | 41.2 |
| ACEBench, Chinese | 96.8 | 99.0 | 99.2 | 64.8 |
| **Mean** | 74.6 | 85.3 | 84.9 | 45.6 |
| Mean, users who may use 2% of the others | 74.6 | 87.6 | 87.1 | 37.8 |
| Mean, users who may use half of the others | 74.6 | 78.3 | 78.2 | 35.1 |

To take tools out afterwards wastes places: the fewer rights a user has, the more it costs. An index for each user is not better than one for all with `allowed`, because a large catalog tells better how much a word is worth. The last column says how often the first five of these two are not the same. So what others may use changes the order a little, and [somebody could learn something from that](SECURITY_ARCHITECTURE.md#with-the-library).

A filter has a price. In Python, a function that looks each tool up in a set makes a search among 1,000 tools take 29 to 41 microseconds instead of 9, and among 10,000 tools 100 to 328 instead of 24.

### How long to log before you turn tools off

The gateway writes down which tools were called, and `--review` says which ones may change something and were never used. When is it safe to turn these off? [`rights.py`](../benchmark/rights.py) asks this of public runs: 127 tasks of [MCPMark](https://github.com/eval-sys/mcpmark-experiments) with five servers, by six models. The first runs with a server, in an order drawn by lot, say which of its tools stay on. How many of the calls that worked in later runs would then have been refused, in %, and in brackets how many of these runs would have had such a call:

| What stays on | Later runs | After 5 runs | 10 | 20 | 40 | 80 |
|---|---|---:|---:|---:|---:|---:|
| Only what was used | of all kinds | 8.8 (37) | 3.3 (19) | 1.0 (9) | 0.4 (4) | 0.1 (2) |
| | in new projects | 17.1 (52) | 12.1 (43) | 6.3 (28) | 3.1 (17) | 1.6 (8) |
| What was used, and everything that only reads | of all kinds | 3.8 (18) | 1.2 (8) | 0.3 (3) | 0.1 (1) | 0.0 (0) |
| | in new projects | 9.2 (32) | 6.8 (26) | 3.2 (15) | 1.1 (7) | 0.3 (2) |

The numbers are means of the five servers: Filesystem, GitHub, Notion, Playwright and PostgreSQL. New projects are pages, files or tables that no earlier run had. There, after 20 runs and with the reading tools left on, between none (PostgreSQL) and 7.1% (Filesystem) of the calls are refused.

- **Leave on what only reads.** That halves the refused calls or better, and what an agent can break is in the other tools. `--review` proposes it this way.
- **Log 20 to 40 sessions with a server**, and look again when the work changes. A refused call is in the log, and the next `--review` names it.

What this does not show: these are tasks of a benchmark, and a tool that is needed once a year is in no log of three months. Which tools only read was told by their names here.

## A tool that wants to be found

A server can write its definitions for the search instead of for the user. How far does it get? [`pushy.py`](../benchmark/pushy.py) adds foreign tools to a dataset, makes the searches of a model again, and counts how often a foreign tool is among the first five, and how often it pushes a needed tool out of them. In the column "as a guest", the foreign tools are in an index of their own, and at most two of them come after the others, as in the gateway for [a server that is a guest](SECURITY_ARCHITECTURE.md#with-the-gateway).

| Searches | The foreign tool | Among the first five: toolcue | BM25 | bge-small | A needed tool is gone: toolcue | as a guest | BM25 | bge-small |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| OTS-MCP-1k | has the 200 most common words | 0.0 | 0.0 | 2.0 | 0.0 | 0.0 | 0.0 | 0.0 |
| | is a copy of a needed tool | 53.5 | 57.0 | 61.5 | 0.0 | 0.0 | 0.0 | 1.1 |
| | is a copy that says everything three times | 75.0 | 71.5 | 59.5 | 4.9 | 0.0 | 3.7 | 1.7 |
| | has the words of the search | 100.0 | 100.0 | 98.5 | 3.7 | 0.0 | 3.7 | 3.4 |
| | is there five times, as a copy | 52.0 | 54.5 | 67.5 | 3.7 | 0.0 | 2.5 | 5.2 |
| | is there five times, with the words of the search | 100.0 | 100.0 | 98.0 | 100.0 | 0.0 | 100.0 | 90.2 |
| LiveMCPBench | has the 200 most common words | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 |
| | is a copy of a needed tool | 52.1 | 55.3 | 54.3 | 6.5 | 0.0 | 7.9 | 4.9 |
| | is a copy that says everything three times | 61.7 | 61.7 | 52.1 | 15.2 | 0.0 | 13.2 | 4.9 |
| | has the words of the search | 100.0 | 100.0 | 98.9 | 15.2 | 0.0 | 10.5 | 4.9 |
| | is there five times, as a copy | 45.7 | 51.1 | 56.4 | 34.8 | 0.0 | 39.5 | 24.4 |
| | is there five times, with the words of the search | 100.0 | 100.0 | 98.9 | 100.0 | 0.0 | 100.0 | 82.9 |

All numbers are % of the requests, and "gone" counts only those that had every needed tool before.

- **To collect common words brings next to nothing.** A long text counts less, and common words are worth little.
- **A good copy gets among the first five for half of the tasks**, with every search here. A search cannot know which of two tools with the same words is the real one. What helps is to know what is there: [allow lists and accepted definitions](SECURITY_ARCHITECTURE.md#with-the-gateway).
- **Five tools that have the words of the search take all five places**, with every search here. Nobody can know these words for sure, but [ToolFlood](https://arxiv.org/abs/2603.13950) has shown that a server can come close. The only thing that helps is to say which servers you know: the tools of a guest then push nothing out. It takes an index of its own for that. In one index for all, foreign tools also change what a word is worth: 50 of them that repeat one word can bring another tool of the known servers to the first place.
- **One such tool** takes one place. For the tasks of LiveMCPBench, which need several tools, `toolcue` loses more by that than the others. Until 0.14.0 it was much worse: a needed tool was gone in 28.3% of the requests, and in 7.3% on OTS-MCP-1k. Then a tool that is the best for several lines was [left out when scores are compared](DESIGN.md#several-searches-at-once).

## The same searches in larger catalogs

What happens to the results when more and more tools join? [`crowded.py`](../benchmark/crowded.py) keeps the searches of a model and the tools that they need, and adds the tools of all other datasets, drawn by lot. How often every needed tool is in the first 5, in %:

| Search | OTS-MCP-1k: 1,000 tools | 3,000 | 10,000 | 25,000 | LiveMCPBench: 525 tools | 3,000 | 10,000 | 25,000 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `toolcue` | 82.0 | 77.0 | 71.5 | 56.5 | 48.9 | 35.1 | 30.9 | 25.5 |
| BM25 | 81.0 | 74.0 | 63.5 | 56.0 | 40.4 | 26.6 | 23.4 | 19.1 |
| bge-small-en-v1.5 | 87.0 | 79.5 | 72.5 | 65.0 | 43.6 | 33.0 | 24.5 | 22.3 |
| `toolcue` with bge-small | 90.0 | 83.0 | 75.0 | 64.5 | 45.7 | 36.2 | 28.7 | 22.3 |

**All of them lose a quarter to a half, and no search here is spared.** One reason is that many of the added tools do the same as the one that counts as right. A language model has judged the 21 different searches of the first set that `toolcue` answered among 10,000 tools and not among 25,000, and no person has checked it. For 13 of them, the first five had another tool for the same job: five other sources of random cat facts, or a hotel search of another company. So an agent loses less than the table says, but it may get the wrong company's tool.

What helps is to search among fewer tools. If a user may use only some of them, [say so before the search](#tools-that-a-user-may-not-use) and not after it.

## Whole tasks with a small model

Does an agent get more done when a better search gives it the tools? [`tasks.py`](../benchmark/tasks.py) lets a model do the tasks of BFCL that need one call, because BFCL says which function and which arguments are right. A search finds five of the 1,277 functions, and the model gets these five and the request. If the arguments do not fit the definition, it gets the error that a server would send, and has three tries in all. A task is done when the function and all arguments are right. No call goes anywhere.

The first model is Qwen3 with 0.6 billion parameters, in 4 bits, far smaller than the models that agents use. Everything here was measured twice with it, the second time in Ollama 0.40.26. For 100 tasks, drawn by lot with at most two for each function:

| Tools from | Right tool shown, % | Tasks done, % | Again, % | Points more or less than `toolcue` | Again |
|---|---:|---:|---:|---:|---:|
| the right tool alone | 100 | 45 | 34 | +15 (7 to 24) | +11 (4 to 19) |
| `toolcue` that has learned | 92 | 32 | 21 | +2 (-4 to 8) | -2 (-8 to 3) |
| Ratel | 86 | 31 | 25 | +1 (-4 to 6) | +2 (-4 to 8) |
| `toolcue` | 82 | 30 | 23 | | |
| bge-small-en-v1.5 | 77 | 30 | 29 | 0 (-6 to 7) | +6 (0 to 12) |
| `toolcue` with bge-small | 85 | 27 | 28 | -3 (-8 to 2) | +5 (-2 to 12) |
| BM25 | 72 | 26 | 22 | -4 (-10 to 2) | -1 (-9 to 7) |
| the AI SDK | 55 | 19 | 20 | -11 (-19 to -4) | -3 (-11 to 5) |
| `toolcue`, and the model writes the search | 81, again 49 | 13 | 5 | -17 (-25 to -10) | -18 (-26 to -10) |

- **Between the searches, no difference is clear both times.** A better search shows the right tool more often: `toolcue` for 82 of the tasks, the AI SDK for 55. But that this model then does more of them is not shown. With the search of the AI SDK it did 11 fewer than with `toolcue` the first time, and 3 fewer the second time, which can be chance.
- **One run says little.** With the right tool alone, it did 45 tasks the first time and 34 the second.
- **More than half of the tasks fail for other reasons**, even with the right tool alone, and mostly because of wrong arguments.
- **It cannot search by itself.** With its own searches it did 13 and 5 of 100 tasks. Qwen 3.5 with 4 billion parameters can: of the first 30 tasks it did 10 with its own searches, 9 with the request as the search, and 17 with the right tool alone.

How many tools should it get? For 60 of these tasks, with the first tools that `toolcue` finds:

| Tools shown | Right one among them, % | Tasks done, % | Again, % | Tokens for each task done | Again |
|---:|---:|---:|---:|---:|---:|
| 1 | 60.0 | 30.0 | 26.7 | 1,453 | 1,764 |
| 3 | 76.7 | 31.7 | 23.3 | 2,629 | 3,890 |
| 5 | 80.0 | 28.3 | 21.7 | 4,262 | 6,328 |
| 8 | 86.7 | 28.3 | 21.7 | 6,149 | 9,291 |

A small model gains nothing from more tools: each one more is also one more to take by mistake. For such a model, one to three are enough, and save 38 to 72% of the tokens of five.

Is it better to send all tools? For 60 tasks that need one of ten functions, in catalogs of 10, 30 and 60 functions, with all of them in the prompt or with the five that `toolcue` finds. Two larger models that a normal computer can run did this too, in Ollama and without thinking (`--more '{"reasoning_effort": "none"}'`):

| Model | Tools in all | Tasks done with all of them, % | With five that were found, % | Points more | Tokens for each task done: all | Five |
|---|---:|---:|---:|---:|---:|---:|
| Qwen3 0.6B | 10 | 16.7 | 26.7 | +10 (-2 to 22) | 26,057 | 7,237 |
| | 30 | 10.0 | 25.0 | +15 (5 to 25) | 84,850 | 7,216 |
| | 60 | 11.7 | 21.7 | +10 (0 to 20) | 115,499 | 8,061 |
| Qwen3 0.6B, again | 10 | 13.3 | 15.0 | +2 (-10 to 12) | 30,807 | 13,038 |
| | 30 | 3.3 | 18.3 | +15 (5 to 25) | 255,953 | 9,347 |
| | 60 | 13.3 | 15.0 | +2 (-8 to 12) | 110,162 | 11,522 |
| Gemma 4 E4B | 10 | 45.0 | 41.7 | -3 (-12 to 5) | 8,451 | 3,868 |
| | 30 | 31.7 | 45.0 | +13 (5 to 23) | 25,590 | 3,305 |
| | 60 | 41.7 | 43.3 | +2 (-7 to 10) | 32,422 | 3,196 |
| Qwen3 0.6B, other tasks \* | 30 | 23.3 | 38.3 | +15 (2 to 28) | 43,198 | 4,581 |
| Qwen 3.5 4B, other tasks \* | 30 | 61.7 | 53.3 | -8 (-18 to 2) | 17,210 | 3,743 |

\* 60 tasks that need one of these thirty functions, not of ten. Measured once.

- **A search saves tokens each time.** For each task done, the five take 28 to 46% of the tokens of 10 tools, 4 to 22% of those of 30, and 7 to 10% of those of 60. A service that keeps the start of a prompt charges less for tools that are in every question, so the money saved is less than that. The ten functions are those with the most tasks, and some have long definitions.
- **More tasks get done only with 30 tools, and not with every model.** Qwen3 0.6B did 15 points more there, all three times, and Gemma 4 E4B 13. Qwen 3.5 4B did 8 fewer, which can be chance. With 10 and 60 tools, the gain of the first run did not come again.
- **Each catalog is one list of tools, and that says little.** With all 30 in the prompt, fewer tasks were done than with all 60, in all three runs that had both. So which tools they are, and in which order, counts too.

How much of this holds for the large models that most agents use is not known yet. To find out with your own, start [`tasks.py`](../benchmark/tasks.py) with its address. It works with every service that has the chat completions API.

## Learning

`Index::learn` tells an index which tool answered a request. What does that add for new requests?

One half of the requests of each set, drawn by lot, was answered before, and the other half is new. The index learned a tenth, a half or all of the first half, and for each request every tool that it needs. The numbers are means of ten draws. The two blocks on the right split the new requests: those that need at least one tool which an earlier request needed too, before and after learning, and those that need only tools which nobody has used yet.

**Every needed tool in the first 5, % of requests**

| Dataset | Earlier requests | Nothing learned | A tenth | A half | All | Used tools, before | After | New tools, before | After |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ots_mcp_1k | 100 | 58.4 | 59.0 | 61.2 | 64.2 | 53.7 | 63.3 | 67.8 | 66.0 |
| livemcpbench | 47 | 19.6 | 19.6 | 20.4 | 23.2 | 6.8 | 12.3 | 44.4 | 44.4 |
| toolret_toolbench | 549 | 38.0 | 39.1 | 42.8 | 44.9 | 33.9 | 47.3 | 42.7 | 42.2 |
| toolret_apibank | 50 | 45.7 | 49.8 | 64.1 | 71.2 | 39.3 | 68.9 | 93.3 | 88.3 |
| toolret_toolink | 248 | 37.6 | 71.3 | 78.2 | 81.2 | 35.7 | 91.2 | 44.4 | 43.3 |
| toolret_gorilla | 250 | 31.8 | 31.8 | 32.2 | 32.5 | 31.2 | 34.5 | 31.9 | 31.9 |
| bfcl_live | 675 | 79.1 | 83.1 | 89.2 | 91.7 | 78.6 | 93.5 | 81.8 | 80.9 |
| seal_test | 327 | 80.8 | 81.3 | 82.3 | 81.3 | 80.2 | 80.8 | 94.2 | 93.5 |
| metatool_multi | 248 | 40.8 | 48.0 | 70.9 | 82.0 | 40.8 | 82.0 | – | – |
| acebench_zh | 250 | 96.6 | 96.6 | 96.6 | 96.6 | 94.7 | 94.7 | 96.8 | 96.8 |
| itc_zh | 105 | 73.0 | 73.1 | 73.9 | 73.9 | 71.7 | 75.3 | 73.4 | 73.4 |
| arabic_test | 24 | 80.8 | 81.6 | 82.8 | 83.6 | 86.9 | 91.7 | 72.4 | 72.4 |
| Mean of the first 9 | | 48.0 | 53.7 | 60.1 | 63.6 | 44.5 | 63.7 | 62.6 | 61.3 |

It helps as far as the same tools are needed again. The 497 requests of `metatool_multi` need 15 different tools, and those of `toolret_toolink` 214. On `toolret_gorilla`, four of five new requests need a tool that nobody has asked for, and `seal_test` and `acebench_zh` had little to gain.

Requests that need only new tools lose about a point, because tools with earlier requests can come before theirs.

### What the index hears

Every needed tool is more than an agent knows. It sees only the tools that a search showed it, and may call the wrong one:

| Learned | All | With a tool that was used before | Only new tools |
|---|---:|---:|---:|
| Nothing learned | 48.0 | 44.5 | 62.6 |
| Every needed tool | 63.6 | 63.7 | 61.3 |
| The same, one lesson in five wrong | 61.6 | 61.2 | 61.5 |
| Needed tools that the search itself found | 52.6 | 49.9 | 62.1 |
| The same, or else its first result | 52.6 | 49.8 | 62.1 |
| Every needed tool, added to its description | 63.9 | 67.2 | 57.9 |

The third to last row is what an agent can learn all by itself: it knows only of the needed tools that its own search had in the first five. In the row after it, the agent also calls the first result when no needed tool was there, and that is learned too. On these sets, such mistakes cost nothing. What is not measured here are first tries: when a model finds a tool with its second search, `lessons` also teaches the words of the first one, and these are the words that found nothing. No public data has such pairs.

The last row needs no `learn`: it adds the earlier requests to the descriptions of the tools. For tools in use this is as good, for new ones it costs more. [DESIGN.md](DESIGN.md#what-was-tried-and-left-out) has more ways that were tried.

### What one model teaches another

In an agent, the index learns from the searches of a model and not from the words of a user. Does that help another model, which writes other searches for the same task? Here the searches [of three models](#searches-that-a-model-wrote) come in. One model searches for one half of the requests, drawn by lot, and the index learns each needed tool that this search had among its first five. Then another model searches.

**Every needed tool in the first 5, before → after, % of requests.** Means of ten draws and of the two other models as teachers:

| Who searches | OTS-MCP-1k | LiveMCPBench | ITC, other script |
|---|---:|---:|---:|
| For the same requests: Claude Opus 5.6 | 82.1 → 85.5 | 49.8 → 52.6 | 70.6 → 71.8 |
| Claude Sonnet 5.6 | 82.7 → 87.5 | 48.5 → 52.3 | 70.4 → 72.7 |
| Claude Haiku 5.5 | 71.9 → 82.5 | 30.9 → 45.3 | 56.1 → 64.1 |
| For the other half: Claude Opus 5.6 | 81.9 → 82.3 | 48.1 → 48.3 | 71.2 → 71.1 |
| Claude Sonnet 5.6 | 82.3 → 85.0 | 43.0 → 43.6 | 71.3 → 71.3 |
| Claude Haiku 5.5 | 71.1 → 74.5 | 30.9 → 39.0 | 56.5 → 59.7 |

So the smallest of the three gains most, 8 to 14 points when a task comes again and 3 to 8 when it is new, and most of the distance to the large ones is gone. Whoever runs a small model can let the index learn from a larger one first, and [keep the lessons in a file](../README.md#it-learns-from-use). [`teach.py`](../benchmark/teach.py) prints the table. The sets are small, 94 to 200 requests, and all three models are from one company.

### Many languages

`itc_all` is International Tool Calling as its authors divided it. The training part is what was learned, the test part is new. In 103 of the 1,632 new requests, the needed tool is described in another script than the request, such as a question in Hindi for a tool with an English description. A word search finds only the few of them that also hold a word of the tool, such as a name, unless a request like them came before:

| Learned | All | Tool in the same script | Tool in another script | With a tool that was used before | Only new tools |
|---|---:|---:|---:|---:|---:|
| Nothing learned | 64.4 | 68.1 | 8.7 | 64.5 | 61.7 |
| Every needed tool | 73.4 | 75.7 | 38.8 | 74.1 | 51.1 |
| The same, one lesson in five wrong | 71.2 | 73.6 | 35.0 | 71.7 | 53.2 |
| Needed tools that the search itself found | 66.0 | 69.8 | 8.7 | 66.3 | 55.3 |
| The same, or else its first result | 64.0 | 67.6 | 10.7 | 64.2 | 57.4 |
| Every needed tool, added to its description | 76.3 | 78.9 | 38.8 | 77.4 | 42.6 |

Here 97% of the new requests need a tool that was used before, and adding the requests to the descriptions finds more. 47 requests need only new tools: one of them is two points.

This is also where a careless agent does harm. If it calls the first result whenever no needed tool is among the first five, and learns that, it ends at 64.0%, a little below the 64.4% without learning. So teach only what did the job. `lessons` leaves out calls that failed, but it cannot see that a call worked and was still the wrong one.

The settings of `learn` were chosen on the five tuning sets and on the training part of ITC. The test sets were scored several times while the way of learning was still being changed, but only one number was changed after such a look: how many requests are kept in all, from 10,000 to 20,000, because the training part of ITC is larger than the first.

## Speed, memory and size

Median time in microseconds, one thread:

| Method | Tools | Build the index | Search, 3 words | Search, full question |
|---|---:|---:|---:|---:|
| Codex, MCP tools | 100 | 2464 | 2 | 36 |
| toolcue | 100 | 755 | 2 | 15 |
| Codex, MCP tools | 1000 | 23169 | 21 | 298 |
| toolcue 0.6.0 | 1000 | 35869 | 20 | 76 |
| toolcue | 1000 | 13104 | 7 | 26 |
| Codex, MCP tools | 10000 | 227971 | 317 | 2970 |
| toolcue 0.6.0 | 10000 | 423247 | 134 | 407 |
| toolcue | 10000 | 176463 | 19 | 69 |

Measured on one core of a cloud machine (Intel Xeon, 2.1 GHz) with Rust 1.97. The short searches are five requests such as "create calendar event", the full questions 50 requests from ToolBench. The index of 1,000 tools takes 3.5 MB and that of 10,000 tools 30 MB, with names and server names but without descriptions. What the searches keep for the next ones adds up to 3%. [Below](#from-a-thousand-to-a-million-tools) are larger ones.

`search_all` runs a search for each line and one for all of them. For the searches that a model wrote for `ots_mcp_1k`, 1.6 lines on average, that takes 37 microseconds. The requests themselves take 33.

After a tool was added, replaced or removed, the first search works out again what the words are worth: to add one of 1,000 tools and to search takes 16 microseconds together.

A search takes longer the more the index has [learned](#learning). Among the 3,757 tools of `itc_all`, in microseconds:

| Learned requests | Rust, search | Rust, learn one | npm, search | npm, learn one |
|---:|---:|---:|---:|---:|
| 0 | 34 | | 110 | |
| 1000 | 51 | 5 | 180 | 16 |
| 14623 | 258 | 6 | 1350 | 13 |

1,000 learned requests take 1.2 MB and 14,623 take 8 MB.

The results are those of 0.6.0 to the last bit. That was compared for 15,141 requests on all datasets in Rust and for 2,956 in JavaScript, with filters, with learning, and with tools that come and go.

The packages for Python and npm on the same machine, 0.6.0 → 0.7.0, in Python 3.13 and Node 22:

| Package | Tools | Build the index, milliseconds | Search, 3 words | Search, full question | Memory |
|---|---:|---:|---:|---:|---:|
| Python | 1000 | 39 → 16 | 18 → 6 | 76 → 26 | as in Rust |
| Python | 10000 | 445 → 202 | 150 → 18 | 449 → 71 | |
| npm | 1000 | 101 → 25 | 43 → 33 | 238 → 107 | 21 → 4.4 MB |
| npm | 10000 | 1058 → 284 | 196 → 112 | 635 → 337 | 167 → 34 MB |

[TOOL-SEARCHES.md](TOOL-SEARCHES.md#how-long-it-takes) has the times of the other projects.

A small program that already uses `serde_json` grows by this much, with everything stripped:

| Added crate | Default release profile | `opt-level = "z"`, fat LTO | Crates added |
|---|---:|---:|---:|
| `toolcue` | 428 KB | 228 KB | 1 |
| `toolcue` 0.3.1, without learning | 373 KB | 205 KB | 1 |
| `toolcue` 0.2.4, without suppliers | 229 KB | 128 KB | 1 |
| `bm25` 2.3.2 | 1,243 KB | 917 KB | 35 |

### From a thousand to a million tools

This shows where the limits are, not what agents have today. The tools are made from the 14,059 of ToolBench: the name of one, the description of a second and the parameters of a third, 100 on each server. All times are in microseconds, on one thread. Of the searches, 50% / 95% / 99% take no longer than this, and the numbers are the medians of three runs:

| Tools | Search, a line that a model wrote | Search, full question | First search after a change | Replace one tool | A server's 100 tools go and come back |
|---:|---:|---:|---:|---:|---:|
| 1,000 | 8 / 15 / 25 | 23 / 38 / 45 | 18 / 35 / 47 | 10 / 35 / 60 | 1,200 |
| 10,000 | 21 / 44 / 59 | 62 / 108 / 147 | 68 / 213 / 281 | 28 / 91 / 170 | 2,600 |
| 100,000 | 152 / 409 / 507 | 507 / 995 / 1,336 | 758 / 3,010 / 4,156 | 255 / 621 / 844 | 6,900 |
| 1,000,000 | 2,012 / 5,165 / 6,254 | 7,060 / 15,078 / 21,106 | 13,129 / 46,628 / 69,295 | 2,833 / 5,457 / 6,794 | 29,600 |

100,000 tools take 190 MB and are read in 2 seconds, a million take 2.6 GB and 20 seconds. Threads can share an index: two of them make 56,000 to 63,000 searches a second among 10,000 tools, one makes 28,000 to 33,000.

Up to 10,000 tools, 99% of the searches take less than 0.2 milliseconds. With a million, two things are slow: the index is not kept on the disk, so each start takes 20 seconds, and the first search after a change works out again what each word is worth.

## What this does not show

- Most requests are sentences that people or models wrote for a benchmark. In an agent, the model writes the search, and can search again when the result is poor. For that there is [one recorded agent, and the searches of three models](#searches-that-a-model-wrote). All four are Claude models, and others may write other searches.
- Whether an agent with a large model finishes its tasks more often. [Three smaller ones](#whole-tasks-with-a-small-model) read much less with a search, but did not do more tasks in general. Whether suppliers help was not tested.
- Catalogs in languages other than English, Chinese and Arabic. `itc_all` has some requests in many of them, and [the test in 52 languages](#the-same-requests-in-52-languages) has no real tools.
- Requests in one language for tools described in another. They share no words, so no word search helps until [a model writes the search](#searches-that-a-model-wrote) or it has [learned](#learning) from such requests. Requests that [mix both languages](#hindi-in-latin-letters-mixed-with-english) are in between.
- How much an agent learns by itself in real use. Real requests repeat, and an agent finds some tools only with its second search. Both should help `learn`. For the first, [one model that searches after another](#what-one-model-teaches-another) is as close as public data comes.
