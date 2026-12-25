# toolcue

[![crates.io](https://img.shields.io/crates/v/toolcue.svg)](https://crates.io/crates/toolcue)
[![PyPI](https://img.shields.io/pypi/v/toolcue.svg)](https://pypi.org/project/toolcue/)
[![npm](https://img.shields.io/npm/v/toolcue.svg)](https://www.npmjs.com/package/toolcue)
[![docs.rs](https://docs.rs/toolcue/badge.svg)](https://docs.rs/toolcue)

Tool search for AI agents. Give it hundreds of MCP or function tools and a short request, and it returns the few that fit.

An agent with many MCP servers cannot send every tool definition to the model on every turn. The usual answer is to send one search tool and load the rest on demand. `toolcue` is the search behind that tool:

- **Fast and small.** About 25 microseconds for a few keywords among 1,000 tools, 80 for a full question. It adds about 230 KB to a size-optimized program, with no model, no network and no `unsafe`. `serde_json` is the only dependency, and it is optional.
- **Made for tool names.** `mcp__github__createPullRequest` is found by "pull request", by `create_pull_request` and by its full name.
- **Covers a request with several steps.** Near-copies of a tool already found are held back, so "check the weather and email it" gets a tool for each part.
- **Knows what the found tools need.** `send_message` needs a `channel_id`. `list_channels` gives it but shares no word with the request, and `toolcue` adds it on demand, from names and schemas alone ([how well](#tools-that-other-tools-need)).
- **Learns from use.** Tell it which tool answered a request, and later requests like it find that tool, whatever its description says and whatever language they are in. On nine datasets, that lifts the requests that get every needed tool from 48% to 64%, or to 53% when it hears only of the tools that it found itself ([how](#it-learns-from-use)).
- **Chinese and Arabic too.** On Chinese tools, nine of the twelve other searches we measured succeed for fewer than 13% of requests, and `toolcue` for 74% and 97% ([numbers](#other-languages)).
- **Always the same answer.** The order in which servers connect, or in which it learned, never changes a result. Equal runs send equal prompts, which prompt caches need.

| You use | Start with |
|---|---|
| Rust | `cargo add toolcue`, then the example below |
| AI SDK | `npm install toolcue`, [one argument](#ai-sdk) |
| Strands Agents | `npm install toolcue`, [one argument](#strands-agents) |
| Pydantic AI | `pip install "toolcue[pydantic-ai]"`, [one argument](#pydantic-ai) |
| FastMCP | `pip install "toolcue[fastmcp]"`, [one argument](#fastmcp) |
| LangChain | `pip install "toolcue[langchain]"`, [one argument](#langchain) |
| LiveKit Agents | `pip install "toolcue[livekit]"`, [one argument](#livekit-agents) |
| Pi, the coding agent | [`pi install npm:toolcue`](#pi) |
| Claude API | an example in [TypeScript](js/README.md#claude-api) and in [Python](python/README.md#claude-api) |
| Other Python | `pip install toolcue`, [three calls](#python) |
| Other JavaScript | `npm install toolcue`, [three calls](#javascript) |

```rust
use serde_json::json;
use toolcue::Index;

let mut index = Index::new();
index.add_json("github", &json!({
    "tools": [
        {
            "name": "createPullRequest",
            "description": "Open a pull request.",
            "inputSchema": { "type": "object", "properties": { "branch": { "type": "string" } } }
        },
        { "name": "listIssues", "description": "List the issues of a repository." }
    ]
})).unwrap();

let hits = index.search("open a pull request for this branch", 5);
assert_eq!(hits[0].name, "createPullRequest");
assert_eq!(hits[0].server, "github");
```

`add_json` reads an MCP `tools/list` result and the tool formats of the OpenAI, Anthropic and Gemini APIs. Without the feature, build tools with `Tool::new("name").description("...")`.

## How well it works

Requests for which **every** needed tool is in the first 5 results, in %:

| Dataset | Tools | zeroclaw | rig | Codex | toolcue |
|---|---:|---:|---:|---:|---:|
| OTS-MCP-1k | 1,000 | 6.5 | 17.5 | 57.0 | **59.5** |
| LiveMCPBench | 525 | 4.3 | 6.4 | 17.0 | **18.1** |
| ToolBench | 14,059 | 1.3 | 3.3 | 29.5 | **38.1** |
| API-Bank | 101 | 28.7 | 20.8 | 40.6 | **42.6** |
| Toolink | 1,804 | 21.9 | 6.4 | 34.2 | **36.6** |
| Gorilla | 907 | 9.6 | 10.6 | **32.8** | 32.4 |
| BFCL live \* | 1,287 | 36.3 | 32.4 | 73.8 | **78.5** |
| Seal-Tools \* | 4,076 | 6.3 | 7.8 | 45.3 | **80.7** |
| MetaTool \* | 199 | 4.8 | 3.8 | 22.1 | **39.8** |
| Mean of the six sets without a star | | 12.0 | 10.8 | 35.2 | **37.9** |
| Mean of all nine | | 13.3 | 12.1 | 39.1 | **47.4** |

\* New requests, but the tools were also in the data used for tuning, which flatters `toolcue`.

These requests are whole sentences. zeroclaw and rig ask the model for a few keywords instead, and those suit them better. The same without filler words such as "the", "I" or "please":

| | zeroclaw | rig | Codex | toolcue |
|---|---:|---:|---:|---:|
| Mean of the six sets without a star | 22.9 | 26.6 | 35.4 | **37.6** |
| Mean of all nine | 26.2 | 29.6 | 39.4 | **46.8** |

And when the agent already knows the name, share of the 525 LiveMCPBench tools that come first:

| | `create_event` | `calendar__create_event` | `mcp__calendar__create_event` | `create event` |
|---|---:|---:|---:|---:|
| zeroclaw | 94.3% | 99.8% | 0.8% | 80.8% |
| rig | 97.1% | 98.9% | 98.7% | 96.4% |
| Codex | 99.0% | 18.3% | 19.4% | 71.2% |
| toolcue | 99.8% | 100.0% | 100.0% | 99.8% |

These are the search rules of three open agents, rebuilt from their source. The products around them do more. Codex has two text layouts: the first table shows the better one, the second the one for MCP tools. Differences below about 3 points are within the noise of these datasets. [BENCHMARK.md](docs/BENCHMARK.md) has the intervals, other measures, Ratel, embedding models, and the commands to repeat it all.

### Other languages

The same measure, with both the requests and the descriptions in Chinese or Arabic:

| Dataset | Tools | zeroclaw | rig | Codex | toolcue |
|---|---:|---:|---:|---:|---:|
| ACEBench, Chinese | 1,316 | 0.4 | 1.0 | 85.0 | **96.8** |
| ITC, Chinese | 2,782 | 0.0 | 1.9 | 55.9 | **74.4** |
| Arabic Function Calling \* | 36 | 49.0 | 44.9 | 55.1 | **83.7** |

\* 49 new requests, but the Arabic rules of `toolcue` were written with other requests for the same 36 tools, which flatters it.

The searches of seven frameworks and of Pi are [further down](#compared).

The requests were written by models that knew the tools, so real ones will do worse everywhere. A request in one language does not find tools described in another, until the index has [learned](#it-learns-from-use) from one like it.

## Tools that other tools need

A search for "message the team that I am late" finds `send_message`. This tool needs a `channel_id` that the user never says, and `list_channels`, which gives it, has no word of the request in it. So the model has to guess, or to search again. `suppliers` finds such tools in the names and schemas:

```rust
use serde_json::json;
use toolcue::Index;

let mut index = Index::new();
index.add_json("chat", &json!([
    {
        "name": "send_message",
        "description": "Send a message.",
        "inputSchema": {
            "type": "object",
            "properties": { "channel_id": { "type": "string" }, "text": { "type": "string" } },
            "required": ["channel_id", "text"]
        }
    },
    { "name": "list_channels", "description": "Show all channels." }
])).unwrap();

let hits = index.search("message the team that I am late", 5);
let suppliers = index.suppliers(&hits, 3);
assert_eq!(suppliers[0].name, "list_channels");
assert_eq!(suppliers[0].param, "channel_id");
assert_eq!(suppliers[0].needed_by, "send_message");
```

It needs no model, no training and no hand-written list of what depends on what. It proposes tools that list, search or read, as far as names and descriptions tell. The one exception is a tool that begins what is missing, such as `login` for a `session_id`. It stays on the same server and goes back two steps: if `list_channels` needs a `team_id`, `list_teams` comes too. The search itself does not change.

Requests for which every needed tool is found, in %:

| Dataset | First 5 | First 5 and up to 3 suppliers | Tools shown, mean | Plain search, as many tools |
|---|---:|---:|---:|---:|
| WorkBench | 46.7 | **65.1** | 6.2 | 51.6 |
| TMDB | 21.0 | **37.0** | 5.7 | 22.4 |
| Spotify | 24.6 | **33.3** | 6.2 | 28.7 |
| tau2, airline | 19.0 | **45.2** | 7.7 | 21.4 |
| tau2, shop | 32.4 | 37.8 | 7.9 | **38.7** |
| BFCL, turns | 56.1 | 56.4 | 6.3 | **59.0** |
| LiveMCPBench | 18.1 | **20.2** | 5.7 | 18.8 |
| MCPVerse | 41.5 | **47.7** | 5.9 | 45.6 |
| UltraTool | 45.8 | **55.0** | 6.3 | 52.6 |
| OTS-MCP-1k | 59.5 | 61.0 | 5.6 | **62.1** |

It helps where an agent has to look something up first. Where the request already has the id, as in BFCL, a longer plain list is as good or better. The rules were written with these requests at hand, so expect less on yours.

How often is a proposal right? On 18 public MCP servers with 1,360 tools, 92% of the proposals were right at the first run, and 78% of what the tools need was found. The right answers were written down before that run, by the AI agent that also wrote the rules, and no person checked them. [BENCHMARK.md](docs/BENCHMARK.md#suppliers) has the servers, the errors, the margins and what was not measured.

| In | Ask for suppliers with |
|---|---|
| Rust, Python, JavaScript | `index.suppliers(...)` with the hits of a search |
| LangChain | `ToolcueToolRetriever(suppliers=3)` |
| FastMCP | `ToolcueSearchTransform(suppliers=3)` |
| LiveKit Agents | `ToolcueSearchStrategy(suppliers=3)` |
| Pydantic AI | `ToolSearch(strategy=search_with_suppliers)` |
| Pi | nothing, they are on |
| Claude API | the examples in [TypeScript](js/README.md#claude-api) and [Python](python/README.md#claude-api) |

The AI SDK and Strands Agents cut the list themselves, so there suppliers would take the place of hits.

## It learns from use

"Book a table for two" shares no word with `create_event`, "Add an event to the calendar", so no word search finds it. When the model gets there in the end, tell the index:

```rust
use toolcue::{Index, Tool};

let mut index = Index::new();
index.add(Tool::new("create_event").server("calendar").description("Add an event to the calendar."));
assert!(index.search("book a table for two", 5).is_empty());

index.learn("book a table for Friday", "calendar", "create_event");

let hits = index.search("book a table for two", 5);
assert_eq!(hits[0].name, "create_event");
```

This needs no model and no training, and takes about 10 microseconds. A new request counts as far as it has the same words as an earlier one, and rare words count more. So one request in Arabic is enough for the next one to find a tool that is described in English.

Requests for which every needed tool is in the first 5, in %. One half of the requests of each dataset, drawn by lot, was learned, and the other half is new:

| Dataset | Before | After |
|---|---:|---:|
| OTS-MCP-1k | 58.4 | **64.2** |
| LiveMCPBench | 19.6 | **23.2** |
| ToolBench | 38.0 | **44.9** |
| API-Bank | 45.7 | **71.2** |
| Toolink | 37.6 | **81.2** |
| Gorilla | 31.8 | 32.5 |
| BFCL live | 79.1 | **91.7** |
| Seal-Tools | 80.8 | 81.3 |
| MetaTool | 40.8 | **82.0** |
| Mean | 48.0 | **63.6** |
| ITC, all languages, 3,757 tools \* | 64.5 | **73.5** |
| ITC, only where request and tool are in different scripts \* | 19.0 | **44.6** |

\* With the 14,623 requests of its training part learned, and the 1,632 of its test part new.

It helps as far as the same tools are needed again. Here the index heard of every needed tool. An agent knows only of the tools that it found, and with these alone the mean rises to 52.6. Requests that need only tools which nobody has used yet lose about one point: 62.6 to 61.3 ([more](docs/BENCHMARK.md#learning)).

**From a chat.** `lessons` reads a finished chat, in Python and JavaScript, and says what there is to learn:

```python
from toolcue import Index, lessons

for request, name in lessons(messages, search="search_tools"):
    index.learn(request, name)
```

It pairs each call that worked with the search that had shown the tool. Searches right before that one which led nowhere count as first tries: when the model looked for "book a table", then for "calendar event", and then called `create_event`, both find it the next time. It knows the messages of the Anthropic, OpenAI and Bedrock Converse APIs and of the frameworks below. Without `search`, it pairs the messages of the user with the tools that were called next. When a chat goes on, give it only the new messages, because what it reads again counts again.

| In | Learns with |
|---|---|
| Rust | `index.learn(request, server, name)` |
| Python, JavaScript | `index.learn(request, name, server)` |
| LangChain | `ToolcueToolRetriever().learn(request, name)` |
| Pydantic AI | `ToolcueSearch().learn(request, name)` |
| AI SDK | `createSearch().learn(request, name)` |
| Strands Agents | `createSearchStrategy().learn(request, name)` |
| FastMCP | `ToolcueSearchTransform().learn(request, name)`, if your server knows which search a call belongs to |
| [MCP gateway](examples/mcp-gateway) | nothing, it learns by itself |

The searches for LiveKit Agents and Pi do not learn yet.

What it learned lives in memory. To keep it, save the pairs, and learn them again at the next start. For each tool the last 50 different requests count. Everyone who searches an index gets the results of what it learned: use one index for each user, or for a team that trusts each other.

## When to use something else

`toolcue` matches words. When a person's own sentence is the query and it shares no words with the right tool or an earlier request, an embedding model finds more: on OTS-MCP-1k, a 0.6B embedder reaches 83.6 nDCG@10 and `toolcue` 63.1. If you already run one, use it. `toolcue` fits when the model writes the query, when names matter, or when a search must cost nothing.

With only a handful of tools, send them all.

## Use it with a framework

### AI SDK

```ts
import { generateText, isStepCount, toolSearch } from "ai";
import { search } from "toolcue/ai";

const result = await generateText({
  model: "openai/gpt-6-luna",
  tools: { search: toolSearch({ search }), ...tools },
  stopWhen: isStepCount(10),
  prompt: "Open a pull request for this branch and tell the team.",
});
```

This takes the place of the SDK's own keyword search. It covers the tools with `deferLoading: true`, by their names and descriptions. The `search` option needs version 7.0.127 of `ai`.

### Strands Agents

```ts
import { Agent } from "@strands-agents/sdk";
import { Offload } from "@strands-agents/sdk/context-manager";
import { searchStrategy } from "toolcue/strands";

const defer = Offload.defer("toolSpecs", { search: "client", searchStrategy });
const agent = new Agent({ tools, contextManager: { strategies: [defer.when({ toolCount: 20 })] } });
```

From 20 tools on, the model gets the parameters of a tool only after a search, and this search takes the place of the SDK's own. It needs version 1.30 of the TypeScript SDK, which still marks `Offload.defer` as experimental. The Python SDK has no tool search yet.

With GPT-5.4 or newer, try `search: "auto"` first: OpenAI then searches itself, and on English sentences it [finds more](docs/BENCHMARK.md#against-models).

### Pydantic AI

```python
from pydantic_ai import Agent
from pydantic_ai.capabilities import ToolSearch
from toolcue.pydantic_ai import search

agent = Agent("mistral:mistral-large-latest", toolsets=[...], capabilities=[ToolSearch(strategy=search, tools="all")])
```

Pydantic AI then uses this search with every model. `search_with_suppliers` also brings [what the found tools need](#tools-that-other-tools-need). `tools="all"` needs version 2.70; before that, mark the tools with `defer_loading=True`. A second search brings tools that the first one did not.

With an OpenAI model, try the default first: OpenAI then searches itself, and on English sentences it [finds more](docs/BENCHMARK.md#against-models). Where a provider has no tool search, the default counts equal words.

### FastMCP

```python
from fastmcp import FastMCP
from toolcue.fastmcp import ToolcueSearchTransform

mcp = FastMCP("Server", transforms=[ToolcueSearchTransform()])
```

It takes the arguments of `BM25SearchTransform` and shows clients the same two tools. With `suppliers=3` it also shows [what the found tools need](#tools-that-other-tools-need).

### LangChain

```python
from langchain.agents import create_agent
from langchain.agents.middleware import ToolSearchMiddleware
from toolcue.langchain import ToolcueToolRetriever

search = ToolSearchMiddleware(retriever=ToolcueToolRetriever(), searchable_tools=tools)
agent = create_agent("openai:gpt-5.5", tools, middleware=[search])
```

It takes the place of `BM25ToolRetriever` and also loads 5 tools per search, unless you pass another `k`. `suppliers=3` adds [what the found tools need](#tools-that-other-tools-need). It needs LangChain 1.6, which still marks this middleware as beta.

### LiveKit Agents

```python
from livekit.agents import Agent
from livekit.agents.beta.toolsets import ToolSearchToolset
from toolcue.livekit import ToolcueSearchStrategy

search = ToolSearchToolset(id="search", tools=[...], search_strategy=ToolcueSearchStrategy())
agent = Agent(instructions="You are a voice assistant.", tools=[search])
```

It takes the place of `BM25SearchStrategy`, also in `ToolProxyToolset`. In LiveKit a new search unloads the tools of the last one. `suppliers=3` adds [what the found tools need](#tools-that-other-tools-need), so that both are there together. It needs version 1.5.3 of `livekit-agents`, which still marks these toolsets as beta.

### Pi

```sh
pi install npm:toolcue
```

`toolcue` then takes the place of the `tool_search` of [Pi](https://pi.dev). This tool is on for MCP servers with `"exposure": "deferred"` in `mcp.json`. `"defaultTools": ["+tool_search"]` in `settings.json` turns it on for all of them, also with `pi-mcp-adapter`. The search inside code mode scripts stays Pi's own.

By default, Pi loads 8 tools per search and prefers those that contain most of the words, which are often the ones with the longest definitions. `toolcue` loads 5, and up to 3 that [these need](#tools-that-other-tools-need). For requests without filler words and the 1,000 tools of OTS-MCP-1k, it finds everything needed in 61.0% instead of 51.5% of the cases, and adds 744 instead of 2,158 tokens to the context. On LiveMCPBench both find 20.2%, with 1,109 and 2,495 tokens ([more](docs/BENCHMARK.md#what-pi-loads)).

At the start, Pi warns that its own search was not loaded. `"extensions": ["-builtin:tool-search"]` in `settings.json` ends that. It needs Pi 1.2.

### Compared

The search that each of them brings along → `toolcue` in its place. Every needed tool in the first 5, in %:

| | English sentences | Without filler words | Chinese, ACEBench | Chinese, ITC | Arabic \* |
|---|---:|---:|---:|---:|---:|
| AI SDK | 14.3 → **37.3** | 27.7 → **37.2** | 1.0 → **90.8** | 0.9 → **71.1** | 51.0 → **65.3** |
| FastMCP | 29.9 → **38.2** | 33.6 → **37.9** | 1.8 → **96.8** | 1.4 → **74.4** | 53.1 → **83.7** |
| LangChain | 28.1 → **38.2** | 33.5 → **37.9** | 4.2 → **96.8** | 12.3 → **74.4** | 0.0 → **83.7** |
| LiveKit Agents | 27.9 → **38.4** | 33.1 → **37.9** | 2.0 → **92.6** | 1.4 → **74.4** | 51.0 → **83.7** |
| Pi | 19.8 → **37.8** | 26.8 → **37.5** | 91.8 → **96.2** | 71.6 → **73.9** | 51.0 → **83.7** |
| Pydantic AI, `keywords` | 11.5 → **38.2** | 23.3 → **37.9** | 2.8 → **96.8** | 9.0 → **74.4** | 51.0 → **83.7** |
| Strands Agents | 35.5 → **38.2** | 35.4 → **37.9** | 1.8 → **96.8** | 0.9 → **74.4** | 49.0 → **83.7** |
| Mastra, no place for another | 31.0 | 34.6 | 0.6 | 0.0 | 46.9 |

\* See [Other languages](#other-languages): this number flatters `toolcue`.

The English columns are means of six datasets, and there the search of Strands Agents is close behind. The AI SDK does not pass the parameters of the tools on, which is why `toolcue` finds less there.

## Use it with a model API

**Anthropic.** Declare the tools with `defer_loading: true`, give the model your own search tool, and answer it with references ([documentation](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)):

```rust
use serde_json::json;
use toolcue::{Index, Tool};

let index: Index = [Tool::new("create_event").description("Add an event.")].into_iter().collect();
let found: Vec<_> = index
    .search("add an event", 5)
    .iter()
    .map(|hit| json!({ "type": "tool_reference", "tool_name": hit.name }))
    .collect();
let answer = json!({ "type": "tool_result", "tool_use_id": "toolu_1", "content": found });
assert_eq!(answer["content"][0]["tool_name"], "create_event");
```

With the official SDKs, the tool runner does the rest: complete examples in [TypeScript](js/README.md#claude-api) and [Python](python/README.md#claude-api).

**OpenAI.** Add `{ "type": "tool_search", "execution": "client", ... }` to `tools`. When the model emits a `tool_search_call`, return a `tool_search_output` with the definitions of the hits ([documentation](https://developers.openai.com/api/docs/guides/tools-tool-search)).

**MCP.** [examples/mcp-gateway](examples/mcp-gateway) is a complete MCP server in one file. It connects to any number of MCP servers and shows the model two tools, `search_tools` and `call_tool`. A search also returns [what the found tools need](#tools-that-other-tools-need), and every call that works [teaches it](#it-learns-from-use) something for the next search.

**rig.** [examples/rig-agent](examples/rig-agent) lets `AgentBuilder::retrieved_tools` pick tools by keyword, without an embedding model.

## Keep it current

```rust
use toolcue::{Index, Tool};

let mut index = Index::new();
index.add(Tool::new("send_email").server("mail").description("Send a message."));
index.add(Tool::new("send_email").server("mail").description("Send a message with files."));
assert_eq!(index.len(), 1);

index.remove("mail", "send_email");
index.remove_server("calendar");
assert!(index.is_empty());
```

Adding, replacing and removing touch only the tool in question. When a server sends `notifications/tools/list_changed`, call `remove_server` and add its new list.

## Leave tools out

```rust
use toolcue::{Index, Tool};

let index: Index = ["read_file", "delete_file"].into_iter().map(Tool::new).collect();
let hits = index.search_where("file", 5, |hit| !hit.name.starts_with("delete"));
assert_eq!(hits.len(), 1);
```

The filter runs before the limit, so a hidden tool never takes a place in the result.

## See why

```rust
use toolcue::{Field, Index, Tool};

let index: Index = [Tool::new("send_email").description("Send a message.")].into_iter().collect();
let reasons = index.explain("email the team", "", "send_email");
assert_eq!((reasons[0].word.as_str(), reasons[0].field), ("email", Field::Name));
```

A low score is not proof that no tool fits. In our tests no threshold told the two cases apart reliably, so let the model decide.

## Python

```sh
pip install toolcue
```

```python
from toolcue import Index

index = Index()
index.add(tools, server="github")          # a tools/list result or a list of tool dictionaries
for hit in index.search("open a pull request", limit=5):
    print(hit.server, hit.name)
```

## JavaScript

```sh
npm install toolcue
```

```ts
import { Index } from "toolcue";

const index = new Index();
index.add(tools, "github");                // a tools/list result or a list of tool objects
for (const hit of index.search("open a pull request")) {
  console.log(hit.server, hit.name);
}
```

The package is the same ranking in TypeScript, without dependencies: 13 KB compressed, for Node 20 or newer, Bun, Deno, browsers and Cloudflare Workers.

## Good to know

- English and Arabic word forms are matched ("creating" finds "create", "احسب" finds "حساب"). Chinese, Japanese and Korean match by pairs of characters, and other languages by whole words, without accents.
- Rust 1.74 or newer. Raising it is a minor version.
- [docs/DESIGN.md](docs/DESIGN.md) explains the ranking and what was tried and dropped.

Licensed under either of [Apache-2.0](LICENSE-APACHE) or [MIT](LICENSE-MIT), at your option. Contributions are accepted under the same terms.
