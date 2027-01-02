# toolcue

[![crates.io](https://img.shields.io/crates/v/toolcue.svg)](https://crates.io/crates/toolcue)
[![PyPI](https://img.shields.io/pypi/v/toolcue.svg)](https://pypi.org/project/toolcue/)
[![npm](https://img.shields.io/npm/v/toolcue.svg)](https://www.npmjs.com/package/toolcue)
[![docs.rs](https://docs.rs/toolcue/badge.svg)](https://docs.rs/toolcue)

Tool search for AI agents. Give it hundreds of MCP or function tools and a short request, and it returns the few that fit. If you use MCP servers, [one line](#your-agent-does-not-find-a-tool) lets your agent find more of their tools. If you make one, [one command](#do-agents-find-your-tools) shows whether agents find yours.

```python
from toolcue import Index

index = Index()
index.add([  # or a tools/list result: index.add(tools, server="github")
    {"name": "create_pull_request", "description": "Open a pull request in a GitHub repository"},
    {"name": "get_forecast", "description": "查询指定城市的天气预报"},
    {"name": "book_appointment", "description": "حجز موعد مع طبيب"},
])
for request in ["open a pull request", "上海明天天气怎么样", "احجز لي موعدًا غدًا"]:
    for hit in index.search(request, limit=5):
        print(hit.name, "<-", request)
```

```text
create_pull_request <- open a pull request
get_forecast <- 上海明天天气怎么样
book_appointment <- احجز لي موعدًا غدًا
```

An agent with many MCP servers cannot send every tool definition to the model on every turn. The usual answer is to send one search tool and load the rest on demand. `toolcue` is the search behind that tool:

- **Chinese and Arabic too.** The last two requests above ask for the weather in Shanghai tomorrow and for an appointment tomorrow. Chinese has no spaces between its words, and an Arabic word comes in many forms. On Chinese tools, 12 of the 19 other projects succeed for fewer than 13% of requests, and `toolcue` for 74% and 97% ([numbers](#other-languages)).
- **Lets the model do the understanding.** Told [how to search](#tell-the-model-how-to-search), a model writes a line for each tool that it needs, and `toolcue` takes them all at once. Among 1,000 MCP tools, that lifts the requests that get every needed tool from 60% to between 72% and 83% with three Claude models. For requests in another script than the tools, such as Hindi or Arabic for tools described in English, it is 55% to 71% instead of 9%. Small open models [do not gain](docs/BENCHMARK.md#small-open-models).
- **Level with embedding models, without one.** With such words, `toolcue` finds as much as three small embedding models, and more than 14 of the 19 other projects that we measured. OpenCode, Strands Agents, Ratel, FastMCP and Codex with function tools are level with it ([all in one table](https://github.com/AbderrhmanAbdellatif/tool-search-benchmark)).
- **Fast and small.** About 7 microseconds for a few keywords among 1,000 tools, 26 for a full question, and 19 and 69 among 10,000. In the same language, the searches of 18 other projects take [3 to 600 times as long](docs/TOOL-SEARCHES.md#how-long-it-takes). It adds about 230 KB to a size-optimized program, with no model, no network and no `unsafe`. `serde_json` is the only dependency, and it is optional.
- **Made for tool names.** `mcp__github__createPullRequest` is found by "pull request", by `create_pull_request` and by its full name.
- **Covers a request with several steps.** Near-copies of a tool already found are held back, so "check the weather and email it" gets a tool for each part.
- **Knows what the found tools need.** `send_message` needs a `channel_id`. `list_channels` gives it but shares no word with the request, and `toolcue` adds it on demand, from names and schemas alone ([how well](#tools-that-other-tools-need)).
- **Learns from use.** Tell it which tool answered a request, and later requests like it find that tool, whatever its description says and whatever language they are in. On nine datasets, that lifts the requests that get every needed tool from 48% to 64%, or to 53% when it hears only of the tools that it found itself ([how](#it-learns-from-use)).
- **Keeps to the rights of a user.** A [filter](#leave-tools-out) takes out what a user may not use before the results are counted. For users with a tenth of the tools, that gets every needed tool for 85% of the requests instead of 75% ([numbers](docs/BENCHMARK.md#tools-that-a-user-may-not-use)). The [gateway](#mcp-gateway) also refuses calls of tools that are off, and definitions that nobody has accepted ([security](docs/SECURITY_ARCHITECTURE.md), [checklist for production](docs/DEPLOYMENT.md)).
- **Always the same answer.** The order in which servers connect, or in which it learned, never changes a result. Equal runs send equal prompts, which prompt caches need.
- **Fits into ten frameworks, mostly with one line.** In Python, Google ADK and Strands Agents have no tool search of their own, and get one this way.
- **Needs no programming in an MCP client.** [One command](#mcp-gateway) puts two tools in front of all your MCP servers.

| You use | Start with |
|---|---|
| MCP servers in an agent with a tool search, such as Codex | `npx -y toolcue wrap --` [before the command of a server](#your-agent-does-not-find-a-tool) |
| Your own MCP server, which agents should find | `npx toolcue check`, [a check without a model](#do-agents-find-your-tools) |
| An agent with MCP servers, and you want to know what it misses | `npx toolcue doctor`, [it reads the settings of your agent](docs/CHECK.md#your-own-agent) |
| An agent that has used your MCP servers for a while | `npx toolcue learn`, [its past sessions teach which words it uses and which calls keep failing](docs/WRAP.md#learn-from-your-past-sessions) |
| An MCP client without a tool search, such as LM Studio | `uvx "toolcue[mcp]"`, [one server in front of all others](#mcp-gateway) |
| Rust | `cargo add toolcue`, then the example below |
| AI SDK | `npm install toolcue`, [one argument](#ai-sdk) |
| TanStack AI | `npm install toolcue`, [one middleware](#tanstack-ai) |
| Strands Agents | `npm install toolcue`, [one argument](#strands-agents), or `pip install "toolcue[strands]"`, [one plugin](#strands-agents) |
| OpenAI Agents SDK | `pip install "toolcue[openai-agents]"`, [one list](#openai-agents-sdk) |
| Google ADK | `pip install "toolcue[google-adk]"`, [one toolset](#google-adk) |
| LangChain | `pip install "toolcue[langchain]"`, [one argument](#langchain) |
| Pydantic AI | `pip install "toolcue[pydantic-ai]"`, [one argument](#pydantic-ai) |
| FastMCP | `pip install "toolcue[fastmcp]"`, [one argument](#fastmcp) |
| LiveKit Agents | `pip install "toolcue[livekit]"`, [one argument](#livekit-agents) |
| Pi, the coding agent | [`pi install npm:toolcue`](#pi) |
| Claude API | an example in [TypeScript](js/README.md#claude-api) and in [Python](python/README.md#claude-api) |
| Other Python | `pip install toolcue`, the example above |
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

## Your agent does not find a tool?

`npx toolcue doctor` reads the settings of your agent and says which tools its search misses. With `--fix`, it puts the line below there for you, after you say yes ([more](docs/CHECK.md#your-own-agent)).

Agents such as Codex and OpenCode do not show all tools of your MCP servers to the model. The model searches for them, mostly by words, and the descriptions often lack these words. Put `npx -y toolcue wrap --` before the command of a server, and your agent gets better descriptions:

```json
{
  "mcpServers": {
    "sentry": {
      "command": "npx",
      "args": ["-y", "toolcue", "wrap", "--", "npx", "-y", "@sentry/mcp-server"]
    }
  }
}
```

They have examples of what agents search for, such as "uncommitted changes" for `git_status`. `toolcue` knows them for 1,212 tools of [88 popular servers](docs/WRAP.md#popular-servers), among them GitHub, Slack, Jira, Notion, Supabase, Playwright and Sentry, and [helps with all others](docs/WRAP.md#all-other-servers). It needs no model and no key, and passes everything else on as it is.

[![For each of 18 tool searches, how often it shows a needed tool: between 19 and 72% with the descriptions as they are, and between 53 and 79% with examples](docs/examples.svg)](docs/WRAP.md#what-it-brings)

This is with the examples in all 525 tools at once, and with the searches of three models that had not seen them. [WRAP.md](docs/WRAP.md) has all numbers, what they do not say, and how to add a server.

**Your agent's past sessions help too.** `npx toolcue learn` reads the session files that Claude Code, Codex and Pi keep on your computer, and `wrap` puts what it finds into the descriptions. This works for every server, and you write nothing. It keeps general words only, and sends nothing to anybody.

- [The words](docs/WRAP.md#the-words) that your agent used right before it called a tool. On new tasks, a needed tool was then shown 3 to 4 points more often.
- What helps with [calls that keep failing](docs/WRAP.md#calls-that-keep-failing). In 759 public runs of six models of 2026, 22% of the failed calls were a mistake that `learn` knew from other runs of the same model. Most of them come from one tool of Notion's server: its definition misled the agent in 49 of the 52 runs that used it. `wrap` knows this one without any sessions.

## Do agents find your tools?

An agent with many MCP servers no longer shows all tools to its model. So a tool can work well and never be used, because its description says "entity" where agents look for "note". For the maker of a server, this shows it:

```sh
npx toolcue check -- node server.js
```

The command repeats the tool searches of 18 open agents and frameworks, such as Codex, OpenCode, Pi and LangChain, and puts your tools among 525 tools of other public servers. First it prints a prompt, with which a model writes what agents would search for. With the answer in a file, it says who finds what:

```text
create_entities: 25%
   0 of 18  save information to memory  (first: ppt/save_presentation)
   0 of 18  remember user preference  (first: playwright/playwright_custom_user_agent)
  14 of 18  create memory entry  (first: basic-memory/create_memory_project)
  Not in its definition: save, information, remember, user, preference, ...

memory: 9 tools, among 516 tools of other servers.
The searches of 18 agents and frameworks show the right tool 24% of the time.
```

This is the memory server of the MCP project, which never says "remember". Sixteen more servers, among them those of Notion, MongoDB, Supabase and Sentry, [are between 26 and 76%](docs/WRAP.md#what-it-brings). A model wrote the searches.

**What helps is simple: end each description with three examples of searches.** With them, a tool was shown for 91% of the tasks that need it, instead of 70%, in a test with 76 tools among 1,000. The searches for the tasks came from two models that had not seen the tools. Three embedding models, which had no part in choosing the examples, gained 6 to 9 points as well.

**And short instructions.** Codex adds the instructions of a server to the text of each of its tools. In four servers that send some, 25 words cost 1 to 4 points, and 169 to 414 words 12 to 18: [the numbers](docs/CHECK.md#keep-the-instructions-short).

It takes a few seconds, needs no model and no key, and runs [in CI](docs/CHECK.md#in-ci), also as a GitHub Action. [CHECK.md](docs/CHECK.md) has all of it, and what it cannot say.

## Tell the model how to search

`toolcue` knows words, and a model knows what they mean: that "book a table" is a calendar event, or what a question in Arabic is about. So let the model do this part. `HOW_TO_SEARCH` is a text for the parameter of your search tool. The model then writes a line for each tool that the task needs, with other words for the same, and `search_all` takes the lines as they are:

```rust
use serde_json::json;
use toolcue::{Index, Tool, HOW_TO_SEARCH};

let search_tools = json!({
    "name": "search_tools",
    "description": "Finds tools and loads them.",
    "input_schema": {
        "type": "object",
        "properties": { "query": { "type": "string", "description": HOW_TO_SEARCH } },
        "required": ["query"]
    }
});

let mut index = Index::new();
index.add(Tool::new("get_forecast").description("Weather of the next days."));
index.add(Tool::new("send_message").description("Write to a person."));

// What a model can write when a user asks: "هل ستمطر غدا؟ أخبر الفريق"
let query = "weather forecast, rain, temperature\nsend message, write to team, notify";
let hits = index.search_all(&[query], 5);
assert_eq!(hits.len(), 2);
```

Requests for which every needed tool is in the first 5 results, in %:

| | The request itself | What a model searched for | The same, best of 19 other projects |
|---|---:|---:|---:|
| OTS-MCP-1k, 1,000 tools | 59.5 | 78.8 | **80.7** |
| LiveMCPBench, tasks for several tools | 18.1 | **41.8** | 38.3 |
| ITC, where request and tool are in different scripts | 8.7 | 65.7 | **66.0** |

[![For each of 23 searches, the tasks that get every needed tool: about a fifth with the request of the user, and about half with the words of a model](docs/tool-searches.svg)](docs/TOOL-SEARCHES.md)

So the words of the model matter more than the search that reads them, and any search gains. What `toolcue` adds are the cases where words are not enough: several tools in one search, full names, other languages, [ids that nobody said](#tools-that-other-tools-need), and requests that a model passes on as they are.

These are means over three models. Claude Opus 5.6 wrote its searches during the work on this library, and Claude Sonnet 5.6 and Claude Haiku 5.5 had no part in it. With each of them alone, `toolcue` finds 72% to 83%, 31% to 49% and 55% to 71%. Small open models that run on a normal computer do not help: with the searches of Qwen2.5 3B and Gemma 4 E4B it is 39% to 45% and 10% to 15% on the first two sets, less than with the request itself. With such a model, search for the request too, `search_all(&[request, query], 5)`: that brings 63% to 64% and 19% to 20%. [`agent.py`](benchmark/agent.py) measures yours, also a local one. [TOOL-SEARCHES.md](docs/TOOL-SEARCHES.md) has all searches and what these numbers do not say. It is of December 2026, and so is the picture. TanStack AI and zeroclaw find more in newer versions, which are in [tool-search-benchmark](https://github.com/AbderrhmanAbdellatif/tool-search-benchmark).

| In | Tell the model with |
|---|---|
| Rust, Python | `HOW_TO_SEARCH` as the description of the parameter, and `search_all` |
| JavaScript | the same, and `searchAll` |
| AI SDK | `{ ...toolSearch({ search }), description: HOW_TO_SEARCH }` ([example](#ai-sdk)) |
| LangChain | `ToolSearchMiddleware(..., search_tool_description=...)` ([example](#langchain)) |
| Pydantic AI | `ToolSearch(..., parameter_description=HOW_TO_SEARCH)` |
| LiveKit Agents | `ToolSearchToolset(..., query_description=HOW_TO_SEARCH)` |
| FastMCP, Google ADK, OpenAI Agents SDK, Pi, Strands Agents for Python, TanStack AI, the [MCP gateway](#mcp-gateway) | nothing, they do it themselves |
| Strands Agents for TypeScript | not possible yet, its text is fixed. But each line counts as a search |

The text asks for English words, and for some in the language of the user. With English words alone, an agent hardly finds a tool that has a Chinese name: Claude Sonnet 5.6 gets every needed tool for 5% of 155 Chinese requests, and with both for 70% ([more](docs/BENCHMARK.md#the-language-of-the-user)).

## How well it works

The tables from here on use the requests as the users wrote them. Requests for which **every** needed tool is in the first 5 results, in %:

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

These requests are whole sentences. In all of these agents a model writes the search instead, and that suits zeroclaw and rig much better. The same measure with [searches that a model wrote](#tell-the-model-how-to-search), where the others got each line as a search of its own:

| | zeroclaw | rig | Codex | toolcue |
|---|---:|---:|---:|---:|
| OTS-MCP-1k | 57.7 | 72.2 | 76.2 | **78.8** |
| LiveMCPBench | 20.9 | 33.0 | 33.7 | **41.8** |
| ITC, request and tool in different scripts | 45.3 | 39.2 | 64.4 | **65.7** |

And when the agent already knows the name, share of the 525 LiveMCPBench tools that come first:

| | `create_event` | `calendar__create_event` | `mcp__calendar__create_event` | `create event` |
|---|---:|---:|---:|---:|
| zeroclaw | 94.3% | 99.8% | 0.8% | 80.8% |
| rig | 97.1% | 98.9% | 98.7% | 96.4% |
| Codex | 99.0% | 18.3% | 19.4% | 71.2% |
| toolcue | 99.8% | 100.0% | 100.0% | 99.8% |

These are the search rules of three open agents in December 2026, rebuilt from their source. The products around them do more. Since then, zeroclaw has got [a better rule](https://github.com/zeroclaw-labs/zeroclaw/pull/13715) on its main branch, which finds 76.0, 34.8 and 50.2% with the searches that a model wrote, and rig has taken its search out. Codex has two text layouts: the first table shows the better one, the second the one for MCP tools. Differences below about 3 points are within the noise of these datasets. [BENCHMARK.md](docs/BENCHMARK.md) has the intervals, other measures, Ratel, embedding models, and the commands to repeat it all.

Do more tasks get done? Not always, but each one takes far fewer tokens. With the five tools that `toolcue` found, a task done took less than half of the tokens that it took with all 10, and about a tenth of those with all 60. With 30 tools, Qwen3 0.6B did 25% of the tasks with five of them and 10% with all (measured again: 18 and 3%), Gemma 4 E4B 45 and 32%, and Qwen 3.5 4B, with 30 others, 53 and 62%. With 10 or 60 there was no clear difference, and between the searches none that was clear both times. Large models are not tested yet ([whole tasks](docs/BENCHMARK.md#whole-tasks-with-a-small-model)).

### Other languages

The same measure, with both the requests and the descriptions in Chinese or Arabic:

| Dataset | Tools | zeroclaw | rig | Codex | toolcue |
|---|---:|---:|---:|---:|---:|
| ACEBench, Chinese | 1,316 | 0.4 | 1.0 | 85.0 | **96.8** |
| ITC, Chinese | 2,782 | 0.0 | 1.9 | 55.9 | **74.4** |
| Arabic Function Calling \* | 36 | 49.0 | 44.9 | 55.1 | **83.7** |

\* 49 new requests, but the Arabic rules of `toolcue` were written with other requests for the same 36 tools, which flatters it.

With its new rule, zeroclaw finds 87.6% in the first row ([benchmark](https://github.com/AbderrhmanAbdellatif/tool-search-benchmark)).

And with the same requests in 52 languages, for 60 made-up tools, the right one is among the first five for 67% in English, 68% in Thai, 64% in Khmer and 71% in Burmese ([more languages](docs/BENCHMARK.md#the-same-requests-in-52-languages)).

The searches of eight frameworks and of Pi are [further down](#compared).

The requests were written by models that knew the tools, so real ones will do worse everywhere. A request in one language does not find tools described in another, unless [a model writes the search](#tell-the-model-how-to-search) or the index has [learned](#it-learns-from-use) from one like it. A request that mixes two, such as Arabic or Hindi with English words, does ([the same requests in seven languages](docs/BENCHMARK.md#the-same-requests-in-seven-languages-for-tools-in-english)).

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
| OpenAI Agents SDK, Strands Agents for Python | `ToolSearch(tools, suppliers=3)` |
| Google ADK | `ToolSearchToolset(tools, suppliers=3)` |
| TanStack AI | `toolSearch(tools, { suppliers: 3 })` |
| Pi | nothing, they are on |
| Claude API | the examples in [TypeScript](js/README.md#claude-api) and [Python](python/README.md#claude-api) |

The AI SDK and Strands Agents for TypeScript cut the list themselves, so there suppliers would take the place of hits.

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
| ITC, all languages, 3,757 tools \* | 64.4 | **73.4** |
| ITC, only where request and tool are in different scripts \* | 8.7 | **38.8** |

\* With the 14,623 requests of its training part learned, and the 1,632 of its test part new.

It helps as far as the same tools are needed again. Here the index heard of every needed tool. An agent knows only of the tools that it found, and with these alone the mean rises to 52.6. Requests that need only tools which nobody has used yet lose about one point: 62.6 to 61.3 ([more](docs/BENCHMARK.md#learning)).

**From a chat.** `lessons` reads a finished chat, in Python and JavaScript, and says what there is to learn:

```python
from toolcue import Index, lessons

for request, name in lessons(messages, search="search_tools"):
    index.learn(request, name)
```

It pairs each call that worked with the search that had shown the tool. Searches right before that one which led nowhere count as first tries: when the model looked for "book a table", then for "calendar event", and then called `create_event`, both find it the next time. It knows the messages of the Anthropic, OpenAI, Gemini and Bedrock Converse APIs and of the frameworks below. Without `search`, it pairs the messages of the user with the tools that were called next. When a chat goes on, give it only the new messages, because what it reads again counts again.

| In | Learns with |
|---|---|
| Rust | `index.learn(request, server, name)` |
| Python, JavaScript | `index.learn(request, name, server)` |
| LangChain | `ToolcueToolRetriever().learn(request, name)` |
| Pydantic AI | `ToolcueSearch().learn(request, name)` |
| OpenAI Agents SDK, Strands Agents for Python | `ToolSearch(tools).learn(request, name)` |
| Google ADK | `ToolSearchToolset(tools).learn(request, name)` |
| LiveKit Agents | `ToolcueSearchStrategy().learn(request, name)` |
| AI SDK | `createSearch().learn(request, name)` |
| TanStack AI | `toolSearch(tools).learn(request, name)` |
| Strands Agents for TypeScript | `createSearchStrategy().learn(request, name)` |
| FastMCP | `ToolcueSearchTransform().learn(request, name)`, if your server knows which search a call belongs to |
| [MCP gateway](#mcp-gateway) | nothing, it learns by itself |

The search for Pi does not learn yet.

**From one model to another.** What the searches of a large model taught the index helps a smaller one, although it writes other searches. When a task came again, the searches of Claude Haiku 5.5 brought every needed tool for 83% instead of 72% of the requests among 1,000 tools, and for 45% instead of 31% of those for several tools ([more](docs/BENCHMARK.md#what-one-model-teaches-another)).

**For the next start.** What it learned lives in memory. In Python, the searches of the frameworks can keep it in a file:

```python
search = ToolcueSearch()        # or ToolcueToolRetriever, ToolSearch and so on
search.keep("lessons.jsonl")    # learns what the file holds, and adds what it learns from now on
```

The file has a line of JSON for each lesson, with the request and the name of the tool, so people can read it, correct it and share it. Elsewhere, save the pairs and learn them again.

For each tool the last 50 different requests count. Everyone who searches an index gets the results of what it learned: use one index for each user, or for a team that trusts each other.

## When to use something else

`toolcue` matches words. When a person's own sentence is the query and it shares no words with the right tool or an earlier request, an embedding model finds more: on OTS-MCP-1k, a 0.6B embedder reaches 83.6 nDCG@10 and `toolcue` 63.1.

When a model writes the query, `toolcue` is level with small embedding models. The two make different mistakes. So if you run an embedding model anyway, join the names that both found, which brings [2 to 3 points more](docs/TOOL-SEARCHES.md#words-or-meaning) than either alone:

```python
def joined(by_words, by_meaning, limit=5):
    points = {}
    for names in (by_words, by_meaning):
        for place, name in enumerate(names):
            points[name] = points.get(name, 0) + 1 / (60 + place)
    return sorted(points, key=points.get, reverse=True)[:limit]
```

With only a handful of tools, send them all. With ten, five found ones already saved [more than half of the tokens](docs/BENCHMARK.md#whole-tasks-with-a-small-model) for each task done, but no model did clearly more tasks.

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

To [tell the model how to search](#tell-the-model-how-to-search), give the tool another description:

```ts
import { HOW_TO_SEARCH } from "toolcue";

const searchTool = {
  ...toolSearch({ search }),
  description: `Finds more tools and loads them for your next step. ${HOW_TO_SEARCH}`,
};
```

### TanStack AI

```ts
import { chat } from "@tanstack/ai";
import { toolSearch } from "toolcue/tanstack";

const search = toolSearch(manyTools);
const stream = chat({ adapter, threadId, messages, tools: alwaysThere, middleware: [search] });
```

The model gets `alwaysThere` and a tool for its searches, and from its next step on what they found. Give the tools to `toolSearch` in place of marking them with `lazy: true`. The messages say what was found, so the next request of a chat has these tools again. On the GPT and Claude models that can take a tool [in the middle of a chat](https://github.com/TanStack/ai/blob/main/docs/advanced/mid-conversation-changes.md), the prompt cache stays. It needs version 1.0 of `@tanstack/ai`.

### Strands Agents

In Python, where the SDK has no tool search, a plugin brings one:

```python
from strands import Agent
from toolcue.strands import ToolSearch

agent = Agent(tools=[...], plugins=[ToolSearch(many_tools)])
```

The model gets the `tools` of the agent and a tool for its searches, and from its next step on what they found. `many_tools` can hold everything that an agent takes, also an `MCPClient`. It needs version 1.62 of `strands-agents`.

In TypeScript:

```ts
import { Agent } from "@strands-agents/sdk";
import { Offload } from "@strands-agents/sdk/context-manager";
import { searchStrategy } from "toolcue/strands";

const defer = Offload.defer("toolSpecs", { search: "client", searchStrategy });
const agent = new Agent({ tools, contextManager: { strategies: [defer.when({ toolCount: 20 })] } });
```

From 20 tools on, the model gets the parameters of a tool only after a search, and this search takes the place of the SDK's own. It needs version 1.30 of the SDK, which still marks `Offload.defer` as experimental. With GPT-5.4 or newer, try `search: "auto"` first: OpenAI then searches itself, and on English sentences it [finds more](docs/BENCHMARK.md#against-models).

### OpenAI Agents SDK

```python
from agents import Agent
from toolcue.openai_agents import ToolSearch

agent = Agent(name="Assistant", tools=[*ToolSearch(tools)])
```

The model gets a tool for its searches, and from its next step on what they found. This works with every model that the SDK can run. To hold back the tools of an MCP server too, give it the filter of the search:

```python
search = ToolSearch(tools)
github = MCPServerStreamableHttp(params, tool_filter=search.filter)
agent = Agent(name="Assistant", tools=[*search], mcp_servers=[github])
```

With GPT-5.4 or newer, try the `ToolSearchTool` of the SDK first: OpenAI then searches itself, and on English sentences it [finds more](docs/BENCHMARK.md#against-models). It needs version 0.24 of `openai-agents`.

### Google ADK

```python
from google.adk.agents import Agent
from toolcue.google_adk import ToolSearchToolset

agent = Agent(name="assistant", model="gemini-3.5-flash", tools=[ToolSearchToolset(tools)])
```

ADK for Python has no tool search of its own. `tools` can hold functions, tools and toolsets such as `McpToolset`. The model gets a tool for its searches, and from its next step on what they found, for the rest of the session: the state of the session keeps the names. It needs version 1.28 of `google-adk`.

### Pydantic AI

```python
from pydantic_ai import Agent
from pydantic_ai.capabilities import ToolSearch
from toolcue.pydantic_ai import search

agent = Agent("mistral:mistral-large-latest", toolsets=[...], capabilities=[ToolSearch(strategy=search, tools="all")])
```

Pydantic AI then uses this search with every model. Add `parameter_description=HOW_TO_SEARCH` to `ToolSearch`, from `toolcue`, to [tell the model how to search](#tell-the-model-how-to-search). `search_with_suppliers` also brings [what the found tools need](#tools-that-other-tools-need). `tools="all"` needs version 2.70; before that, mark the tools with `defer_loading=True`. A second search brings tools that the first one did not.

With an OpenAI model, try the default first: OpenAI then searches itself, and on English sentences it [finds more](docs/BENCHMARK.md#against-models). Where a provider has no tool search, the default counts equal words.

### FastMCP

```python
from fastmcp import FastMCP
from toolcue.fastmcp import ToolcueSearchTransform

mcp = FastMCP("Server", transforms=[ToolcueSearchTransform()])
```

It takes the arguments of `BM25SearchTransform` and shows clients the same two tools, but tells the model [how to search](#tell-the-model-how-to-search). `how_to_search` takes a text of your own. With `suppliers=3` it also shows [what the found tools need](#tools-that-other-tools-need).

### LangChain

```python
from langchain.agents import create_agent
from langchain.agents.middleware import ToolSearchMiddleware
from toolcue import HOW_TO_SEARCH
from toolcue.langchain import ToolcueToolRetriever

search = ToolSearchMiddleware(
    retriever=ToolcueToolRetriever(),
    searchable_tools=tools,
    search_tool_description=f"Finds more tools and loads them for your next turn. {HOW_TO_SEARCH}",
)
agent = create_agent("openai:gpt-5.5", tools, middleware=[search])
```

It takes the place of `BM25ToolRetriever` and also loads 5 tools per search, unless you pass another `k`. The description [tells the model how to search](#tell-the-model-how-to-search). `suppliers=3` adds [what the found tools need](#tools-that-other-tools-need). It needs LangChain 1.6, which still marks this middleware as beta.

### LiveKit Agents

```python
from livekit.agents import Agent
from livekit.agents.beta.toolsets import ToolSearchToolset
from toolcue import HOW_TO_SEARCH
from toolcue.livekit import ToolcueSearchStrategy

search = ToolSearchToolset(
    id="search", tools=[...], search_strategy=ToolcueSearchStrategy(), query_description=HOW_TO_SEARCH
)
agent = Agent(instructions="You are a voice assistant.", tools=[search])
```

It takes the place of `BM25SearchStrategy`, also in `ToolProxyToolset`. `query_description` [tells the model how to search](#tell-the-model-how-to-search). In LiveKit a new search unloads the tools of the last one. `suppliers=3` adds [what the found tools need](#tools-that-other-tools-need), so that both are there together. It needs version 1.5.3 of `livekit-agents`, which still marks these toolsets as beta.

### Pi

```sh
pi install npm:toolcue
```

`toolcue` then takes the place of the `tool_search` of [Pi](https://pi.dev), and tells the model [how to search](#tell-the-model-how-to-search). This tool is on for MCP servers with `"exposure": "deferred"` in `mcp.json`. `"defaultTools": ["+tool_search"]` in `settings.json` turns it on for all of them, also with `pi-mcp-adapter`. The search inside code mode scripts stays Pi's own.

By default, Pi loads 8 tools per search and prefers those that contain most of the words, which are often the ones with the longest definitions. `toolcue` loads 5, and up to 3 that [these need](#tools-that-other-tools-need). With [the searches](#tell-the-model-how-to-search) of Claude Opus 5.6 among the 1,000 tools of OTS-MCP-1k, both find everything needed for about 83% of the requests, but `toolcue` adds 715 instead of 1,247 tokens to the context. On LiveMCPBench it finds 51% instead of 45%, with 1,049 instead of 2,385 tokens ([more](docs/BENCHMARK.md#what-pi-loads)).

At the start, Pi warns that its own search was not loaded. `"extensions": ["-builtin:tool-search"]` in `settings.json` ends that. It needs Pi 1.2.

### Compared

The search that each of them brings along → `toolcue` in its place. Every needed tool in the first 5, in %:

| | A model's searches, 1,000 tools | A model's searches, tasks for several tools | A user's sentences | Chinese, ACEBench | Chinese, ITC | Arabic \* |
|---|---:|---:|---:|---:|---:|---:|
| AI SDK | 65.7 → **78.2** | 28.7 → **40.8** | 14.3 → **37.3** | 1.0 → **90.6** | 0.9 → **71.1** | 51.0 → **65.3** |
| FastMCP | 78.0 → **78.8** | 31.9 → **41.8** | 29.9 → **38.4** | 1.8 → **96.8** | 1.4 → **74.4** | 53.1 → **83.7** |
| LangChain | 77.7 → **78.8** | 32.6 → **41.8** | 28.1 → **38.4** | 4.2 → **96.8** | 12.3 → **74.4** | 0.0 → **83.7** |
| LiveKit Agents | 78.2 → **79.0** | 31.2 → **41.1** | 27.9 → **38.4** | 2.0 → **92.4** | 1.4 → **74.4** | 51.0 → **83.7** |
| Pi | 76.5 → **78.8** | 34.8 → **41.8** | 19.8 → **37.9** | 91.8 → **96.2** | 71.6 → **73.9** | 51.0 → **83.7** |
| Pydantic AI, `keywords` | 64.8 → **78.8** | 23.8 → **41.8** | 11.5 → **38.4** | 2.8 → **96.8** | 9.0 → **74.4** | 51.0 → **83.7** |
| Strands Agents, TypeScript | **79.0** → 78.8 | 37.2 → **41.5** | 35.5 → **38.4** | 1.8 → **96.8** | 0.9 → **74.4** | 49.0 → **83.7** |
| TanStack AI 1.16.0 | 67.5 → **78.8** | 25.5 → **41.8** | 15.3 → **38.4** | 1.0 → **96.8** | 0.9 → **74.4** | 51.0 → **83.7** |
| Mastra, no place for another | 77.0 | 33.3 | 31.0 | 0.6 | 0.0 | 46.9 |

\* See [Other languages](#other-languages): this number flatters `toolcue`.

The first two columns are from [Tell the model how to search](#tell-the-model-how-to-search), and the third is the mean of six datasets. When a model writes the search and one or two tools are enough, more than half of these searches are level with `toolcue`. The AI SDK does not pass the parameters of the tools on, which is why `toolcue` finds less there. [TOOL-SEARCHES.md](docs/TOOL-SEARCHES.md) has more projects.

TanStack AI 1.17.0 ranks with BM25 ([our change](https://github.com/TanStack/ai/pull/2671)), and finds 79.3 and 31.6% in the first two columns ([newer versions of all](https://github.com/AbderrhmanAbdellatif/tool-search-benchmark)).

## Use it with a model API

**Anthropic.** Declare the tools with `defer_loading: true`, give the model your own search tool, [with a text that says how to search](#tell-the-model-how-to-search), and answer it with references ([documentation](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)):

```rust
use serde_json::json;
use toolcue::{Index, Tool};

let index: Index = [Tool::new("create_event").description("Add an event.")].into_iter().collect();
let found: Vec<_> = index
    .search_all(&["create calendar event, schedule meeting"], 5)
    .iter()
    .map(|hit| json!({ "type": "tool_reference", "tool_name": hit.name }))
    .collect();
let answer = json!({ "type": "tool_result", "tool_use_id": "toolu_1", "content": found });
assert_eq!(answer["content"][0]["tool_name"], "create_event");
```

With the official SDKs, the tool runner does the rest: complete examples in [TypeScript](js/README.md#claude-api) and [Python](python/README.md#claude-api).

**OpenAI.** Add `{ "type": "tool_search", "execution": "client", ... }` to `tools`. When the model emits a `tool_search_call`, return a `tool_search_output` with the definitions of the hits ([documentation](https://developers.openai.com/api/docs/guides/tools-tool-search)).

**rig.** [examples/rig-agent](examples/rig-agent) lets `AgentBuilder::retrieved_tools` pick tools by keyword, without an embedding model.

## MCP gateway

One MCP server in front of all your others, for every MCP client. The model gets two tools, `search_tools` and `call_tool`, instead of hundreds. There is nothing to program:

1. Move your servers to a file of their own. It has the format that most clients share:

   ```json
   {
     "mcpServers": {
       "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/home/me"] },
       "docs": { "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer ${DOCS_TOKEN}" } }
     }
   }
   ```

2. See in a terminal what a search finds. `uvx` comes with [uv](https://docs.astral.sh/uv/), and gets Python 3.13 if you do not have it:

   ```sh
   uvx --python 3.13 "toolcue[mcp]" /home/me/servers.json --search "read a file"
   ```

3. Give your client only this server. In VS Code, the key is `servers`:

   ```json
   {
     "mcpServers": {
       "tools": {
         "command": "uvx",
         "args": ["--python", "3.13", "toolcue[mcp]", "/home/me/servers.json", "/home/me/lessons.jsonl"]
       }
     }
   }
   ```

If your file names variables, such as `${DOCS_TOKEN}`, add them to the `"env"` of this server too. Many clients pass on only a few, such as `PATH`.

It tells the model [how to search](#tell-the-model-how-to-search), and a search also brings [what the found tools need](#tools-that-other-tools-need). The 50 tools of three reference servers (filesystem, memory and everything) take 38 KB of definitions. With the gateway, the model starts with 1.2 KB, and a search brings 3 to 6 KB.

- **Local and remote servers.** If a remote server wants you to sign in, your browser opens, and the sign-in is kept in `~/.toolcue`. A server that stopped is started again, one that does not start stops no other, and new tools of a server are found at once.
- **It learns.** When a tool that a search showed did its work, later searches with the same words find it. `lessons.jsonl` keeps [these lessons](#it-learns-from-use) for the next start, and a team can share the file. It holds what the model searched for. Without it, the gateway forgets them at the end.
- **It knows more than the definitions.** For [popular servers](docs/WRAP.md#popular-servers), a search also finds the tools by what agents usually search for, and the model reads no word more. In the [test with 69 of them](docs/WRAP.md#what-it-brings), its search then showed a needed tool for 73% instead of 63% of the searches of a recorded agent. Where agents often call a tool of such a server in a way that always fails, the definition [says what helps](docs/WRAP.md#calls-that-keep-failing). For other servers, put your own `"searches"` into the file, [as for the check](docs/CHECK.md#start).
- **You decide what is there.** A server with `"disabled": true` stays off, and so do the tools in its `"disabledTools": ["delete_*"]`. With `"enabledTools"` only the named ones are on, and with `"readOnly": true` those that say that they change nothing. What is off is not found, and a call of it does not reach the server.
- **A server that you do not know well pushes no other out.** With `"guest": true`, its tools come after those of the other servers, whatever words it writes into them. Without that, [five foreign tools can fill all places](docs/BENCHMARK.md#a-tool-that-wants-to-be-found) of a search.
- **No server changes its tools behind your back.** `--lock tools.lock.json --accept` writes down how all tools are defined, for you or your team to read. Started with `--lock tools.lock.json`, the gateway holds back each tool that is new or has changed, until somebody accepts it.
- **It can say what happened, and what was never needed.** `--audit calls.jsonl` adds a line for each search and call: when, which tool, and how it ended, but not what was in it. After a while, add `--review` in a terminal: it prints which tools may change something and were never used, and the `"enabledTools"` without them. In public runs of six models, the tools of the first 20 sessions with a server, and all that only read, were enough for [97% of the calls in new projects](docs/BENCHMARK.md#how-long-to-log-before-you-turn-tools-off). [How the protection is built](docs/SECURITY_ARCHITECTURE.md), [what it cannot stop](docs/THREAT_MODEL.md), [what is kept](docs/PRIVACY.md), and a [checklist for production](docs/DEPLOYMENT.md).

What to know before:

- Your client now asks you about `call_tool`, not about each tool behind it. If you allow it for good, you allow them all. So turn off the tools that no model should call, and start the gateway with `--reading-tool`: it then has a third tool, which calls only those that say that they change nothing. Allow this one for good, and your client still asks you about all others.
- Only tools pass through: no resources, no prompts, and no questions of a server to you or your model.
- The model has to write the searches, and [small ones](docs/BENCHMARK.md#small-open-models), such as Qwen2.5 3B, are not good at it.
- Some clients find their tools themselves and do not need it, but [better descriptions](#your-agent-does-not-find-a-tool) can help them too. Such clients are Claude Code, Codex, [Cursor](https://cursor.com/blog/dynamic-context-discovery), GitHub Copilot in its CLI and [in VS Code](https://code.visualstudio.com/updates/v1_118), OpenCode and Pi. And below [about 30 tools](https://docs.github.com/en/copilot/concepts/agents/copilot-cli/tool-search), a search costs more than it saves.

It runs on Python 3.11 or newer. [examples/mcp-gateway](examples/mcp-gateway) is a smaller one in Rust, to build your own.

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

The filter runs before the limit, so a hidden tool never takes a place in the result. It also never decides which other tools are found, only in which order. Check again when the tool is called, because a model can name one that it was never shown ([how](docs/SECURITY_ARCHITECTURE.md#with-the-library)).

## See why

```rust
use toolcue::{Field, Index, Tool};

let index: Index = [Tool::new("send_email").description("Send a message.")].into_iter().collect();
let reasons = index.explain("email the team", "", "send_email");
assert_eq!((reasons[0].word.as_str(), reasons[0].field), ("email", Field::Name));
```

A low score is not proof that no tool fits. In our tests no threshold told the two cases apart reliably, so let the model decide.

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

The package is the same ranking in TypeScript, without dependencies: 15 KB compressed, for Node 20 or newer, Bun, Deno, browsers and Cloudflare Workers.

## Good to know

- English and Arabic word forms are matched ("creating" finds "create", "احسب" finds "حساب"). Chinese, Japanese, Korean, Thai, Lao, Khmer and Burmese match by pairs of characters, and other languages by whole words, without accents.
- Rust 1.74 or newer. Raising it is a minor version.
- [docs/DESIGN.md](docs/DESIGN.md) explains the ranking and what was tried and dropped.

Licensed under either of [Apache-2.0](LICENSE-APACHE) or [MIT](LICENSE-MIT), at your option. Contributions are accepted under the same terms.
