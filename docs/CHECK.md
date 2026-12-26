# Do agents find your tools?

An agent with many MCP servers does not show all their tools to its model. The model searches for them, and most searches match words. So a tool can work well and never be used, because its description says "entity" where agents look for "note".

`toolcue check` shows whether that happens to your MCP server. It repeats the tool searches of 18 open agents and frameworks, puts your tools among 525 tools of 69 other public servers, and counts who finds them. It needs Node 20 or newer, no model and no key, and takes a few seconds.

- [Start](#start)
- [Read the result](#read-the-result)
- [What helps](#what-helps)
- [In CI](#in-ci)
- [What is repeated, and how exactly](#what-is-repeated-and-how-exactly)
- [What it does not say](#what-it-does-not-say)

## Start

Name the command that starts your server, or its URL:

```sh
npx toolcue check -- node server.js
npx toolcue check https://example.com/mcp
```

This lists the tools and prints a prompt. Give the prompt to a model, and it writes what agents would search for. A coding agent can do all of it: "Run `npx toolcue check -- node server.js` and follow what it says."

Then put the answer into a file, next to how MCP clients start your server:

```json
{
  "mcpServers": {
    "tickets": { "command": "node", "args": ["server.js"] }
  },
  "searches": {
    "create_ticket": ["report a bug", "open support request", "file an issue"],
    "close_ticket": ["mark issue as done", "resolve support request"]
  }
}
```

```sh
npx toolcue check toolcue.json
```

- Several servers can be in the file, and `"tool"` is then `"server/tool"` where two have the same name. A server with `"disabled": true` stays off.
- `${NAME}` and `${NAME:-default}` are environment variables. A server from a file gets the variables in its `"env"` and the usual ones, such as `PATH`. A server after `--` gets all of yours.
- Instead of `"mcpServers"`, the file can have `"tools"`, the list from an answer to `tools/list`. The name and the instructions of the server can be there as `"server"` and `"instructions"`.
- The same text for two tools means that either of them is right.
- Write searches in every language in which your users write. Two of the 18 searches read only the letters a to z.

Real searches are better than those of a model. If your server or client has logs of them, use these.

## Read the result

This is the [memory server](https://www.npmjs.com/package/@modelcontextprotocol/server-memory) of the MCP project, version 2.2.4. Claude Opus 5.6 wrote six searches for each of its nine tools:

```text
create_entities: 25%
   0 of 18  save information to memory  (first: ppt/save_presentation)
   0 of 18  remember user preference  (first: playwright/playwright_custom_user_agent)
   0 of 18  store note about person  (first: basic-memory/delete_note)
  14 of 18  create memory entry  (first: basic-memory/create_memory_project)
   0 of 18  save fact for later  (first: ppt/save_presentation)
  13 of 18  add new contact to memory  (first: basic-memory/create_memory_project)
  Not in its definition: save, information, remember, user, preference, store, note, person, entry, fact
...
memory: 9 tools, among 516 tools of other servers.
The searches of 18 agents and frameworks show the right tool 24% of the time.
```

- **`14 of 18`** is the number of searches that show the tool. Each gives the model as many tools as it does by default, between 3 and 12.
- **`first`** is the tool that most of the others put first instead.
- **`Not in its definition`** are the words of the searches that the name, the title and the description lack. A tool cannot be found by them.

The server keeps what a user wants to be remembered. Its definitions speak of entities, relations and observations, and never say "remember", "forget" or "memory".

To repeat it, save [`memory.json`](../examples/check/memory.json) and run `npx toolcue check memory.json`. The [folder](../examples/check) has eight more servers.

Two more kinds of tools are named below the searches, if there are any. Some have no description. Others have a parameter name that not every agent accepts: the tool search of Pi leaves out a tool if a name in its schema, at any depth, is not made of up to 64 of `a-z`, `A-Z`, `0-9`, `_`, `.` and `-`, because a model provider could refuse the whole request. In the MongoDB server 3.6.0, this happens to `find`, `aggregate`, `explain` and `export`, because of `$meta` and `$vectorSearch`.

The result also says so when the instructions of the server [hide its tools](#keep-the-instructions-short).

## What helps

**End the description with two or three searches as examples:**

> Creates a ticket in the tracker. For example: report a bug; open support request; file an issue.

The command proposes them: every second search, from the least found on. The others stay in the file, for the next check.

### One tool among 1,000

This was measured with 76 tools of [OTS-MCP-1k](https://github.com/ai3inc/opentoolsearch), each among 999 others. Claude Opus 5.6 wrote six searches for each tool, and saw only the definitions. Two other models, Claude Sonnet 5.6 and Claude Haiku 5.5, had searched for tools for the 108 tasks that need one of the 76, and saw only the tasks. How often was the tool shown that the task needs?

| Examples in the description | Shown | Gain, with 95% interval | Tools with more, with less |
|---|---:|---:|---:|
| None | 69.7% | | |
| 1 | 80.6% | 10.9 (7.3 to 15.0) | 53, 5 |
| 2 | 86.9% | 17.3 (12.5 to 22.2) | 59, 2 |
| **3** | **91.3%** | **21.6 (15.8 to 27.5)** | **61, 3** |
| 6 | 95.2% | 25.5 (19.3 to 32.0) | 68, 0 |

- **It is not a trick for these 18 searches.** With three examples, three small embedding models, which had no part in it, show the tool for 88.8%, 88.8% and 86.2% of the tasks instead of 82.9%, 79.7% and 79.1%.
- **It also works when everybody does it.** With examples in all 76 tools at once, the tasks for these tools go from 84.8% to 94.9%, where every equal tool counts. The tasks for all other tools go from 83.8% to 83.0%.
- **It holds for other tasks.** With the searches of one model for one task in the description, the searches of the two others for other tasks showed the tool for 92.1% instead of 68.3%, for 27 kinds of tools. It was better for 26 and worse for none.
- **The result of the check says something about real searches.** Tools that are found by the six searches are also found for the tasks: the rank correlation is 0.75. The levels are alike too, with 50% of the six searches and 57% of those for the tasks. That a tool is found by the words of its own name says nothing: for the 1,000 tools, these words show it 98% of the time.

The tools are the first right one of each task that needs a single tool. Six of them are left out, because Claude Opus 5.6 had already seen searches for them. [`findable.mjs`](../benchmark/findable.mjs) and [`findable.py`](../benchmark/findable.py) print these numbers.

### All tools of a server

The tools of one server are alike, so with new words they also compete with each other. In nine servers, every tool got the examples that the command proposes: three of its six searches, or two of three for Firecrawl, Postman and Sentry. All searches are those of Claude Opus 5.6, which had also read the requests in Sentry's own evals. Only those count that are not in a description:

| Server | Tools | Without examples | With examples | Tools with more, with less |
|---|---:|---:|---:|---:|
| Notion 2.7.0 | 24 | 46% | 56% | 15, 8 |
| Playwright 0.0.88 | 25 | 58% | 67% | 20, 1 |
| Supabase 0.23.0 | 37 | 62% | 70% | 24, 7 |
| Sentry 4.9.0 | 86 | 82% | 88% | 28, 6 |
| Memory 2.2.4, of the MCP project | 9 | 31% | 37% | 7, 1 |
| Postman 2.15.0 | 42 | 79% | 84% | 13, 6 |
| MongoDB 3.6.0 | 27 | 64% | 69% | 15, 9 |
| Firecrawl 3.47.0 | 41 | 74% | 78% | 12, 4 |
| Filesystem 2.6.0, of the MCP project | 18 | 54% | 58% | 9, 5 |

This is less than in the first test, but so is the measure: there, the other searches of the file rose only from 57 to 66%, while the tool was shown for 91% of the tasks instead of 70%. Whether whole servers gain as much for real tasks has not been measured.

Where the examples of two tools say the same, such as "save" and "memory" in all nine tools of the memory server, they do not tell the tools apart. Give each tool examples that only this one can serve.

The [files](../examples/check) and [`whole.mjs`](../benchmark/whole.mjs) repeat it. The table does not say which server is best: one model wrote all searches, and some of the 525 other tools do the same as those of a server.

### Keep the instructions short

An MCP server can send [instructions](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) about how to use it. Codex adds them to the text of every tool of the server, and searches there. So a long text makes these tools look alike: a word such as "issue" is then in all of them. And a tool with many words counts less than a short one of another server. Four of the nine servers send instructions. How often Codex shows the right tool:

| Server | Words | Without them | First 25 words | First 50 | All | As many other words |
|---|---:|---:|---:|---:|---:|---:|
| Firecrawl | 414 | 83% | 82% | 80% | 65% | 46% |
| Supabase | 186 | 68% | 65% | 60% | 53% | 35% |
| Sentry | 169 | 88% | 84% | 78% | 76% | 72% |
| Postman | 25 | 85% | 83% | 83% | 83% | 82% |

In the last column, nobody searches for the words, so only the length counts. The `bm25` crate, which Codex uses, gives the same numbers, at most a point apart. Of the other 17 searches, only that of Pi reads the instructions. It weighs them on their own, and there they change little: from 1 point less to 4 points more.

So say in one or two sentences what the server is for and when to use it, since agents show this to the model. What belongs to one tool is better in its description. The command names the instructions when they cost 3 points or more, and [`instructions.mjs`](../benchmark/instructions.mjs) prints this table.

### If the server is not yours

You cannot change the descriptions of a server that somebody else makes. But the [MCP gateway](../README.md#mcp-gateway) of `toolcue` reads the same file, and with `"searches"` in it, it finds the tools by these words too. The model does not see them, so they cost no tokens. With [`memory.json`](../examples/check/memory.json) from above, this finds `add_observations`, and without its searches nothing:

```sh
uvx --python 3.13 "toolcue[mcp]" memory.json --search "remember that I like tea"
```

With the six searches for each of the 76 tools, the five results of the gateway had the tool for 97% of the tasks that need it, instead of 90%. That is a gain of 6.9 points (2.6 to 11.9), with 14 tools better and 2 worse. For the tasks of the other tools, it stays at 94%. [`findable.mjs`](../benchmark/findable.mjs) prints this as well.

### Where it comes from

The idea is old. [Doc2query](https://arxiv.org/abs/1904.08375) adds queries to the texts in the index of a search engine, and [Re-Invoke](https://arxiv.org/abs/2408.01875) to the tools in the index of a tool search. Here they are in the definition, where every agent has them, and the searches are those that agents ship. They cost about 12 words for each tool, also where an agent shows all tools to its model.

### The next check

**Keep the other searches in the file.** An example in the description finds the tool because it is there, so the check no longer counts it. For the other searches, it says how often they show the tool now, and how often without the examples:

```text
create_ticket: 61% (50% without the examples)
```

## In CI

`--min` makes the command fail when the tools are shown less often:

```sh
npx toolcue check toolcue.json --min 60
```

As a GitHub Action, with the result in the summary of the run:

```yaml
- uses: AbderrhmanAbdellatif/toolcue@v0.9.0
  with:
    file: toolcue.json
    min: 60
```

The step needs Node 20 or newer, which GitHub's runners have, and whatever starts your server. The same version always gives the same result. A new version can repeat newer searches, so fix the version.

| Option | |
|---|---|
| `--min PERCENT` | Exit code 1 if the tools are shown less often |
| `--prompt` | Only the prompt, for the tools that have no searches yet |
| `--alone` | Without the tools of other servers |
| `--json` | The result as JSON, with the searches that found each tool |

Exit code 2 means that the check could not be made, for example because a server did not start.

To say in your README that you do this:

```md
[![tools checked with toolcue](https://img.shields.io/badge/tools_checked_with-toolcue-2b6cb0)](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/CHECK.md)
```

## What is repeated, and how exactly

The rules are written again in TypeScript, from the source of these versions, December 2026:

| Search | Shows | Ranks by | Reads, besides name and description |
|---|---:|---|---|
| [Codex](https://github.com/openai/codex/blob/2c3aa99/codex-rs/core/src/tools/handlers/mcp.rs), MCP tools | 8 | BM25 | server, title, parameter names, instructions of the server |
| [OpenCode](https://www.npmjs.com/package/@opencode/codemode) 2.6.7, code mode | 10 | BM25 | server, parameter names |
| [Pi](https://www.npmjs.com/package/@earendil-works/pi-codemode) 1.11.0 | 8 | words found, then BM25 | server, parameters, instructions of the server |
| [MCP adapter for Pi](https://www.npmjs.com/package/pi-mcp-adapter) 7.0.1 | 12 | points for words | server |
| [Qwen Code](https://github.com/QwenLM/qwen-code/blob/abeddfb/packages/core/src/tools/tool-search.ts) | 5 | points for words | server |
| [zeroclaw](https://github.com/zeroclaw-labs/zeroclaw/blob/d309b29/crates/zeroclaw-tools/src/mcp_deferred.rs) | 5 | points for words | server, parameter names |
| [LibreChat](https://www.npmjs.com/package/@librechat/agents) 4.2.41 | 5 | BM25, with a threshold | server |
| [Ratel](https://crates.io/crates/ratel-ai-core) 0.12.0-rc.7 | 5 | BM25 | parameters |
| [LangChain](https://pypi.org/project/langchain/) 1.7.1, `BM25ToolRetriever` | 5 | BM25 | server, parameter names |
| [Pydantic AI](https://pypi.org/project/pydantic-ai/) 2.84.0, `keywords` | 10 | words counted | |
| [FastMCP](https://pypi.org/project/fastmcp/) 4.2.11, `BM25SearchTransform` | 5 | BM25 | server, parameters |
| [LiveKit Agents](https://pypi.org/project/livekit-agents/) 1.9.7, `BM25SearchStrategy` | 5 | BM25 | parameters |
| [Haystack](https://pypi.org/project/haystack-ai/) 3.6.0, `SearchableToolset` | 3 | BM25L | |
| [AI SDK](https://www.npmjs.com/package/ai) 7.1.20, `toolSearch()` | 5 | points for words | |
| [Mastra](https://www.npmjs.com/package/@mastra/core) 1.91.0, `ToolSearchProcessor` | 5 | BM25 and points for the name | server |
| [Strands Agents](https://www.npmjs.com/package/@strands-agents/sdk) 1.30.0, TypeScript | 5 | BM25 | server |
| [TanStack AI](https://www.npmjs.com/package/@tanstack/ai) 1.16.0 | 10 | words counted | |
| [rig](https://github.com/0xPlaygrounds/rig/blob/2768d70/corpus/base/src/tool_search.rs) | 5 | points for words | server |

Each was compared with its original on 940 searches and requests, for the tools of OTS-MCP-1k and of LiveMCPBench. The originals ran their own code, and Codex and rig, which cannot be called alone, the rules of [`methods.rs`](../benchmark/src/methods.rs).

- All but Codex and Ratel give the same tools in the same order.
- Codex and Ratel do for 98%. They first write every script in Latin letters, sign by sign, and some of the tools are described in Chinese. The check only does this for accents. For 211 requests in Chinese, they find other tools than the check says.
- OpenCode and LibreChat list tools by name when a search has no word that they can read. For LibreChat, that is every search without Latin letters. The check counts this as nothing found.
- The rule of zeroclaw is from its main branch of 26 December 2026, and not yet in a release. It was compared once, on 2,097 texts, with the functions of its source, and gave the same.

[`ported.mjs`](../benchmark/ported.mjs) makes this comparison, and `npm test` repeats a part of it.

`toolcue` itself is not among the 18, because a check should not grade by the search of its author.

The tools of the other servers come from [LiveMCPBench](https://github.com/icip-cas/LiveMCPBench) (Apache-2.0). If one of its servers has the same tools as yours, it is left out.

## What it does not say

- **Closed searches are not in it.** How Claude Code, Cursor and others search is not published. The maker of an MCP server for IDA has [looked at what they do](https://www.babush.me/how-agents-search-mcp-tools.html). The searches of the Claude and OpenAI APIs run on their servers.
- **Searches by meaning are not in it.** For them, missing words matter less, but [examples helped them too](#what-helps).
- **To be shown is not to be used.** Whether the model then takes the tool, and fills in its parameters, needs tests with a model.
- **The percentage depends on the searches in your file and on the other tools.** Use it to compare versions of your server, and not to compare servers whose searches somebody else wrote.
- **All models in the test above are from one maker.** Others may use other words.
