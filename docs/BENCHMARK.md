# Benchmark

How often does a search return the tools that a request needs? Seventeen sets of tools and requests, the search rules of three open agents, the searches of seven frameworks and of the coding agent Pi, and `toolcue`.

## Repeat it

```sh
python3 benchmark/prepare.py                    # downloads the data, about 130 MB
cd benchmark
cargo run --release                             # about 5 minutes on two cores
cargo run --release --features ratel            # adds Ratel

pip install "../python[pydantic-ai,fastmcp,langchain,livekit]"
python3 frameworks.py                           # the Python frameworks, about 25 minutes

(cd ../js && npm ci && npm run build)
npm install --no-save ai@7.1.20 @mastra/core@1.91.0 @strands-agents/sdk@1.30.0 zod@4 \
  @earendil-works/pi-coding-agent@1.11.0 ../js
node frameworks.mjs                             # the TypeScript frameworks and Pi, about an hour
```

`prepare.py` reads every dataset from its own source at a fixed revision. Only a sample of 195 Arabic requests is kept in this repository.

## What is compared

| Name | Rule | Source |
|---|---|---|
| zeroclaw | Counts the words of the request that occur anywhere in `server__name description` | [`tool_search.rs`](https://github.com/zeroclaw-labs/zeroclaw/blob/50241cd/crates/zeroclaw-tools/src/tool_search.rs), `50241cd` |
| rig | 3 points for a word of the name, 2 for a part of it, 1 for a word of the description | [`tool_search.rs`](https://github.com/0xPlaygrounds/rig/blob/f84883b/corpus/base/src/tool_search.rs), `f84883b` |
| Codex, MCP tools | BM25 (`bm25` 2.3.2) over names, server, description and parameter names | [`mcp.rs`](https://github.com/openai/codex/blob/acf9ff2/codex-rs/core/src/tools/handlers/mcp.rs), `acf9ff2` |
| Codex, function tools | The same over name, description, and parameter names and descriptions | [`tool_search.rs`](https://github.com/openai/codex/blob/acf9ff2/codex-rs/tools/src/tool_search.rs), `acf9ff2` |
| Ratel (BM25) | [`ratel-ai-core`](https://crates.io/crates/ratel-ai-core) 0.12.0-rc.7 without its embedding model | the published crate |

These are search rules and not products. The first four are rebuilt in [`methods.rs`](../benchmark/src/methods.rs) from the source above, because they cannot be called alone. For zeroclaw and rig the agents' own code was also run on four of the datasets, and it gave the same numbers. The Codex rules were checked by reading only. In a real session Codex also indexes the instructions of an MCP server, which these datasets do not have, and zeroclaw lists the names of all tools in its prompt.

## Data

| Dataset | Use | Tools | Requests | Tools per request | Source |
|---|---|---:|---:|---:|---|
| `bfcl_written`: BFCL v4, written | tuning | 1,287 | 1,000 | 1.3 | [gorilla](https://github.com/ShishirPatil/gorilla), Apache-2.0 |
| `seal_dev`: Seal-Tools, dev | tuning | 4,076 | 700 | 2.6 | [Seal-Tools](https://github.com/fairyshine/Seal-Tools), Apache-2.0 |
| `metatool_single`: MetaTool, one tool, 2,000 drawn | tuning | 199 | 2,000 | 1.0 | [MetaTool](https://github.com/HowieHwong/MetaTool), MIT |
| `toolret_apigen`: APIGen in ToolRet | tuning | 3,605 | 1,000 | 1.3 | [MFTR](https://github.com/LittleDinoC/MFTR) |
| `ots_mcp_1k`: OTS-MCP-1k | test | 1,000 | 200 | 1.5 | [OpenToolSearch](https://github.com/ai3inc/opentoolsearch), Apache-2.0 |
| `livemcpbench`: LiveMCPBench | test | 525 | 94 | 2.7 | [LiveMCPBench](https://github.com/icip-cas/LiveMCPBench), Apache-2.0 |
| `toolret_toolbench`: ToolBench in ToolRet | test | 14,059 | 1,099 | 2.4 | MFTR |
| `toolret_apibank`: API-Bank in ToolRet | test | 101 | 101 | 1.7 | MFTR |
| `toolret_toolink`: Toolink in ToolRet | test | 1,804 | 497 | 2.1 | MFTR |
| `toolret_gorilla`: Gorilla, Hugging Face, in ToolRet | test | 907 | 500 | 1.0 | MFTR |
| `bfcl_live`: BFCL v4, live | test | 1,287 | 1,351 | 1.0 | gorilla |
| `seal_test`: Seal-Tools, out of domain | test | 4,076 | 654 | 3.0 | Seal-Tools |
| `metatool_multi`: MetaTool, two tools | test | 199 | 497 | 2.0 | MetaTool |
| `acebench_zh`: ACEBench, Chinese | test | 1,316 | 500 | 1.1 | [ACEBench](https://github.com/ACEBench/ACEBench), MIT |
| `itc_zh`: International Tool Calling, Chinese | test | 2,782 | 211 | 1.0 | [ITC](https://github.com/QingChengLineOne/International-Tool-Calling-ITC-dataset), no license stated |
| `arabic_dev`: Arabic Function Calling, 146 rows | tuning | 36 | 146 | 1.0 | [Arabic Function Calling](https://huggingface.co/datasets/HeshamHaroon/Arabic_Function_Calling), Apache-2.0 |
| `arabic_test`: the same, 49 other rows | test | 36 | 49 | 1.0 | the same |

**Tuning and test.** Every setting of `toolcue` was chosen on the four English tuning sets, and the Arabic rules were written with `arabic_dev`. The test sets were run when the settings were final, and nothing was changed because of them. Two things to know:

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

`toolcue` is not first everywhere. Ratel is ahead on `bfcl_live`, and the Codex rule for MCP tools finds more complete sets on `toolret_gorilla`. The Codex rows move by up to one point from run to run, because the `bm25` crate returns equal scores in random order.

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

<a id="pydantic-ai-and-fastmcp"></a>

## Python frameworks

Four frameworks can hide tools behind a search:

- Pydantic AI 2.84.0 leaves the search to the provider with OpenAI and Anthropic models. Otherwise, or with `strategy="keywords"`, it counts the words that request and tool share.
- FastMCP 4.2.11 has `BM25SearchTransform`.
- LangChain 1.7.1 has `ToolSearchMiddleware`, by default with `BM25ToolRetriever`.
- LiveKit Agents 1.9.7 has `ToolSearchToolset`, by default with `BM25SearchStrategy`. It passes on the names and descriptions of the parameters, but not their allowed values.

[`frameworks.py`](../benchmark/frameworks.py) runs their own code, and `toolcue` through its integrations. The last row holds for Pydantic AI, FastMCP and LangChain. The server is a prefix of the tool's name.

**Every needed tool in the first 5, % of requests**

| Search | ots_mcp_1k | livemcpbench | toolret_toolbench | toolret_apibank | toolret_toolink | toolret_gorilla | bfcl_live | seal_test | metatool_multi | Mean of the first 6 | Mean |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Pydantic AI, `keywords` | 8.0 | 1.1 | 0.9 | 32.7 | 18.1 | 8.2 | 35.2 | 13.5 | 1.4 | 11.5 | 13.2 |
| FastMCP, `BM25SearchTransform` | 44.5 | 14.9 | 23.5 | 38.6 | 34.0 | 23.8 | 70.2 | 45.9 | 6.6 | 29.9 | 33.6 |
| LangChain, `BM25ToolRetriever` | 38.5 | 13.8 | 25.9 | 40.6 | 25.4 | 24.2 | 68.5 | 50.2 | 12.1 | 28.1 | 33.2 |
| LiveKit Agents, `BM25SearchStrategy` | 40.5 | 12.8 | 20.8 | 38.6 | 32.8 | 21.6 | 71.9 | 45.3 | 5.4 | 27.9 | 32.2 |
| LiveKit Agents with toolcue | 59.5 | 21.3 | 38.1 | 42.6 | 36.6 | 32.4 | 73.4 | 80.7 | 39.8 | 38.4 | 47.2 |
| The others with toolcue | 59.5 | 20.2 | 38.1 | 42.6 | 36.6 | 32.4 | 78.5 | 80.7 | 39.8 | 38.2 | 47.6 |

These searches are made for a few words chosen by a model, and here they get whole sentences. So the same again without filler words such as "the", "I" or "please":

| Search | ots_mcp_1k | livemcpbench | toolret_toolbench | toolret_apibank | toolret_toolink | toolret_gorilla | bfcl_live | seal_test | metatool_multi | Mean of the first 6 | Mean |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Pydantic AI, `keywords` | 40.0 | 7.4 | 9.8 | 38.6 | 24.7 | 19.2 | 51.5 | 32.3 | 4.8 | 23.3 | 25.4 |
| FastMCP, `BM25SearchTransform` | 56.0 | 18.1 | 29.8 | 38.6 | 34.0 | 25.0 | 69.7 | 47.7 | 14.3 | 33.6 | 37.0 |
| LangChain, `BM25ToolRetriever` | 58.0 | 17.0 | 32.5 | 40.6 | 26.4 | 26.6 | 66.3 | 52.4 | 27.2 | 33.5 | 38.6 |
| LiveKit Agents, `BM25SearchStrategy` | 56.0 | 17.0 | 30.0 | 38.6 | 32.8 | 24.2 | 71.1 | 48.2 | 15.7 | 33.1 | 37.1 |
| LiveKit Agents with toolcue | 59.5 | 20.2 | 37.6 | 41.6 | 36.6 | 32.0 | 72.1 | 78.6 | 40.0 | 37.9 | 46.5 |
| The others with toolcue | 59.5 | 20.2 | 37.6 | 41.6 | 36.6 | 32.0 | 77.3 | 78.6 | 40.0 | 37.9 | 47.0 |

**Other languages**

| Search | acebench_zh | itc_zh | arabic_test |
|---|---:|---:|---:|
| Pydantic AI, `keywords` | 2.8 | 9.0 | 51.0 |
| FastMCP, `BM25SearchTransform` | 1.8 | 1.4 | 53.1 |
| LangChain, `BM25ToolRetriever` | 4.2 | 12.3 | 0.0 |
| LiveKit Agents, `BM25SearchStrategy` | 2.0 | 1.4 | 51.0 |
| LiveKit Agents with toolcue | 92.6 | 74.4 | 83.7 |
| The others with toolcue | 96.8 | 74.4 | 83.7 |

Pydantic AI, FastMCP and LiveKit Agents split text at spaces and punctuation, so a Chinese sentence is one long word. LangChain reads only the letters A to Z and digits: nothing is left of an Arabic request, and of a Chinese one only the Latin words and numbers in it.

**Looking up the 525 tools of livemcpbench by name, %**

| Search | `calendar_create_event`, first | `calendar_create_event`, in 5 | `create_event`, first | `create_event`, in 5 | `create event`, first | `create event`, in 5 |
|---|---:|---:|---:|---:|---:|---:|
| Pydantic AI, `keywords` | 92.6 | 100.0 | 85.5 | 99.6 | 80.2 | 96.0 |
| FastMCP, `BM25SearchTransform` | 91.0 | 98.3 | 90.7 | 99.0 | 86.9 | 97.0 |
| LangChain, `BM25ToolRetriever` | 100.0 | 100.0 | 93.0 | 98.9 | 93.0 | 98.9 |
| LiveKit Agents, `BM25SearchStrategy` | 94.9 | 99.4 | 95.8 | 99.6 | 92.0 | 97.3 |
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
| AI SDK with toolcue | 58.5 | 19.1 | 35.6 | 41.6 | 36.6 | 32.4 | 65.0 | 70.2 | 39.8 | 37.3 | 44.3 |
| Strands Agents with toolcue | 59.5 | 20.2 | 38.1 | 42.6 | 36.6 | 32.4 | 78.5 | 80.7 | 39.8 | 38.2 | 47.6 |
| Pi with toolcue | 59.5 | 18.1 | 37.5 | 42.6 | 36.6 | 32.4 | 78.5 | 80.7 | 39.8 | 37.8 | 47.3 |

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
| AI SDK with toolcue | 90.8 | 71.1 | 65.3 |
| Strands Agents with toolcue | 96.8 | 74.4 | 83.7 |
| Pi with toolcue | 96.2 | 73.9 | 83.7 |

The three frameworks split text at spaces and punctuation, so a Chinese sentence is one long word. Pi finds the words with `Intl.Segmenter`. In the AI SDK, the missing parameters cost `toolcue` most on the Arabic set, where many words of a request stand only there.

Without filler words, Mastra is slightly ahead of `toolcue` in the AI SDK on `ots_mcp_1k` and `livemcpbench`, level on `toolret_apibank` and behind on the other six. Strands Agents comes closest on English sentences: 35.5 against 38.2 on the first six sets. Pi is made for a few words, and finds much less with whole sentences.

<a id="what-pi-loads"></a>

**What Pi loads**

What a search finds stays in the context of Pi until the end of the session. When the model does not say how many tools it wants, Pi loads 8 and `toolcue` 5. This table counts all of them, and takes 4 characters of their definitions in JSON as one token:

| Search | ots_mcp_1k, every needed tool, % | Tokens | livemcpbench, every needed tool, % | Tokens |
|---|---:|---:|---:|---:|
| Pi, `tool_search` | 24.5 | 3,623 | 18.1 | 3,470 |
| Pi with toolcue | 59.5 | 679 | 18.1 | 1,024 |
| Pi, `tool_search`, without filler words | 51.5 | 2,158 | 20.2 | 2,495 |
| Pi with toolcue, without filler words | 59.5 | 680 | 18.1 | 971 |

These are the two sets with tools of MCP servers. A long definition contains more words of any request, so Pi often puts the longest ones first. `livemcpbench` has only 94 requests: two points are two requests.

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
| **toolcue** | 63.1 | 59.5 | 54.0 |
| Claude tool search (BM25), Opus 5.5 at maximum effort | 61.8 | 53.0 | 60.5 |
| Claude tool search (BM25), Haiku 5.5 | 57.1 | 51.0 | 54.0 |

An embedding model is clearly better at a person's own sentences. Claude writes its own query for its keyword search, while `toolcue` got the request as it is, so those rows compare whole systems and not two ranking rules. The set was made by the authors of an embedding model, from data close to its training data, as they say themselves.

## Speed, memory and size

Median time in microseconds, one thread:

| Method | Tools | Build the index | Search, 3 words | Search, full question |
|---|---:|---:|---:|---:|
| Codex, MCP tools | 100 | 3507 | 3 | 49 |
| toolcue | 100 | 1977 | 5 | 37 |
| Codex, MCP tools | 1000 | 34935 | 29 | 443 |
| toolcue | 1000 | 32680 | 41 | 121 |
| Codex, MCP tools | 10000 | 303085 | 360 | 4582 |
| toolcue | 10000 | 335010 | 168 | 525 |

Measured on one core of a cloud machine (Intel Xeon, 2.8 GHz) with Rust 1.97. The short searches are five requests such as "create calendar event", the full questions 50 requests from ToolBench. The index of 1,000 tools takes 3.2 MB and that of 14,059 tools 39 MB, with names and server names but without descriptions.

The npm package in Node 22, on the same machine:

| Tools | Build the index | Search, 3 words | Search, full question |
|---:|---:|---:|---:|
| 100 | 8435 | 19 | 97 |
| 1000 | 102042 | 50 | 228 |
| 10000 | 935123 | 187 | 525 |

A small program that already uses `serde_json` grows by this much, with everything stripped:

| Added crate | Default release profile | `opt-level = "z"`, fat LTO | Crates added |
|---|---:|---:|---:|
| `toolcue` | 230 KB | 130 KB | 1 |
| `bm25` 2.3.2 | 1,232 KB | 905 KB | 34 |

## What this does not show

- The requests are sentences that people or models wrote for a benchmark. In an agent, the model writes a short query and can search again when the result is poor. We know of no public data for that. The tables without filler words come closest.
- Whether an agent finishes its task more often. That needs runs with real models, which cost money and were not done.
- Languages other than English, Chinese and Arabic. Japanese and Korean are split like Chinese, but were not measured.
- Requests in one language for tools described in another. They share no words, so no word search helps.
