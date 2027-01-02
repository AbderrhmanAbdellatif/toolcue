# Do agents find your tools?

An agent with many MCP servers does not show all their tools to its model. The model searches for them, and most searches match words. So a tool can work well and never be used, because its description says "entity" where agents look for "note".

`toolcue check` shows whether that happens to your MCP server. It repeats the tool searches of 18 open agents and frameworks, puts your tools among 525 tools of 69 other public servers, and counts who finds them. It needs Node 20 or newer, no model and no key, and takes a few seconds.

Do you use a server that somebody else makes? Then [`toolcue wrap`](WRAP.md) helps your agent to find its tools, and [`toolcue doctor`](#your-own-agent) says which ones it misses.

- [Start](#start)
- [Your own agent](#your-own-agent)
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

This lists the tools. For [popular servers](WRAP.md#popular-servers), `toolcue` knows what agents would search for, and the result comes at once. For all others, it prints a prompt. Give the prompt to a model, and it writes the searches. A coding agent can do all of it: "Run `npx toolcue check -- node server.js` and follow what it says."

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
- `"instructions"`, `"enabledTools"`, `"disabledTools"` and `"readOnly"` in the entry of a server show the result with other instructions and without some tools.
- Write searches in every language in which your users write. Two of the 18 searches read only the letters a to z.

Real searches are better than those of a model. If your server or client has logs of them, use these.

## Your own agent

`doctor` says which of your tools your agent will not find. `check` is for the maker of a server; this is for those who use servers that others made:

```sh
npx toolcue doctor
npx toolcue doctor --agent codex
npx toolcue doctor --fix
```

It reads the MCP settings of your agents, starts their servers as each agent does, and says for each server how often a search shows its tools, which tools are seldom found and with which words. It uses the searches that toolcue knows for [popular servers](WRAP.md#popular-servers); for others, `--prompt` prints a prompt that lets a model write some. For Codex, OpenCode and Pi it repeats their own search. Claude Code, Claude Desktop and Cursor do not publish theirs, and that of VS Code is not repeated, so there the numbers are the mean of the 18, as a guide. It changes nothing. It also names the tools whose [calls keep failing](WRAP.md#calls-that-keep-failing), and after `npx toolcue learn` it says for how many tools [your past sessions](WRAP.md#learn-from-your-past-sessions) have words.

`--fix` puts `npx -y toolcue@VERSION wrap --` before the command of the servers where [it helps](WRAP.md), with the version of `doctor` itself. It shows each change, asks, and keeps a copy of the old file next to it. Only your own settings change: for a file in a project folder, which others may use too, it says what to put there. First `npx` fetches toolcue once, because before npm 11.6.1 several servers that install it at the same moment can break its cache.

| Agent | Settings that it reads |
|---|---|
| Codex | what `codex mcp list` says; `--fix` changes `config.toml` |
| Claude Code | `~/.claude.json`, `.mcp.json`, and [its plugins](#servers-of-plugins) |
| Claude Desktop | `claude_desktop_config.json` |
| Cursor | `~/.cursor/mcp.json` and `.cursor/mcp.json` |
| VS Code | `mcp.json` of your profile and of the project, `~/.copilot/mcp-config.json` and `.mcp.json` |
| OpenCode | `opencode.json` of your settings and of the project |
| Pi | `~/.pi/agent/mcp.json` and `.pi/mcp.json` |

- **Your servers start from your home folder**, so that nothing in the current folder takes part: there, `npx` would run a package of its `node_modules`.
- **Servers of files in the current folder**, and those of yours that use it, such as with `${workspaceFolder}` or `${CLAUDE_PROJECT_DIR}`, start only after you say yes, or with `--project`: whoever wrote the folder chose what they run. The question shows the command, the folder and the names of the variables that the files set, and marks those that can run other code, such as `NODE_OPTIONS`.
- **Not read:** claude.ai connectors, plugins that are not from a marketplace (such as those of claude.ai, of a skills folder or of `--plugin-dir`), other profiles of VS Code, and managed settings.
- **A server can fail to start** where it needs a sign-in that only your agent has, or a variable that your agent does not give it.
- **A server with a URL** is checked, but `--fix` leaves it, since `wrap` needs a command ([how](WRAP.md#start)).
- **No secret is printed:** values of `env` and of headers, and what looks like a key, are hidden.

### Servers of plugins

For the plugins of Claude Code, `doctor` asks `claude plugin list --json`, so `claude` has to be on your `PATH`. As Claude Code does, it takes the servers of the plugins that are on in this folder, without those that you turned off in `/mcp` and those with the same command or URL as one of yours. A plugin that only a file of this folder turns on starts only after your yes. A server that takes settings that you gave the plugin is not started.

`--fix` leaves these servers: the next update of the plugin would overwrite the change. To have `wrap` for one all the same, turn it off in `/mcp`, which Claude Code remembers for this project, and add your own:

```sh
claude mcp add --scope user playwright -- npx -y toolcue@0.17.0 wrap -- npx @playwright/mcp@latest
```

The words after the last `--` are the command in the plugin, as `claude plugin list --json` shows it. This is only for a command that does not use a file of the plugin (`${CLAUDE_PLUGIN_ROOT}`), whose folder changes with each update; a server with a URL needs [a program that makes a local one of it](WRAP.md#start). The tools then have other names, such as `mcp__playwright__…` instead of `mcp__plugin_playwright_playwright__…`, so rules and skills that name the old ones no longer match.

## Read the result

This is the [memory server](https://www.npmjs.com/package/@modelcontextprotocol/server-memory) of the MCP project, version 2.2.4. Claude Opus 5.6 wrote six searches for each of its nine tools:

```text
create_entities: 23%
   0 of 18  save information to memory  (first: ppt/save_presentation)
   0 of 18  remember user preference  (first: playwright/playwright_custom_user_agent)
   0 of 18  store note about person  (first: basic-memory/delete_note)
  13 of 18  create memory entry  (first: basic-memory/create_memory_project)
   0 of 18  save fact for later  (first: ppt/save_presentation)
  12 of 18  add new contact to memory  (first: basic-memory/create_memory_project)
  Not in its definition: save, information, remember, user, preference, store, note, person, entry, fact
...
By agent: Pydantic AI 46% (57%), OpenCode 37% (44%), Codex 35% (43%), Pi 31% (41%), ...
In brackets: if the descriptions had the other searches as examples.

memory: 9 tools, among 516 tools of other servers.
The searches of 18 agents and frameworks show the right tool 22% of the time.
If the descriptions had the other searches as examples, it would be 32%.
```

- **`13 of 18`** is the number of searches that show the tool. Each gives the model as many tools as it does by default, between 3 and 12.
- **`first`** is the tool that most of the others put first instead.
- **`Not in its definition`** are the words of the searches that the name, the title and the description lack. A tool cannot be found by them.

The server keeps what a user wants to be remembered. Its definitions speak of entities, relations and observations, and never say "remember", "forget" or "memory".

To repeat it, save [`memory.json`](../python/toolcue/searches/memory.json) and run `npx toolcue check memory.json`.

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
| None | 71.1% | | |
| 1 | 81.9% | 10.9 (7.1 to 14.9) | 53, 6 |
| 2 | 87.6% | 16.5 (11.8 to 21.4) | 60, 2 |
| **3** | **91.9%** | **20.8 (15.2 to 26.6)** | **62, 2** |
| 6 | 96.0% | 24.9 (18.6 to 31.5) | 68, 1 |

- **It is not a trick for these 18 searches.** With three examples, three small embedding models, which had no part in it, show the tool for 88.8%, 88.8% and 86.2% of the tasks instead of 82.9%, 79.7% and 79.1%.
- **It also works when everybody does it.** With examples in all 76 tools at once, the tasks for these tools go from 85.5% to 95.4%, where every equal tool counts. The tasks for all other tools go from 84.4% to 83.5%.
- **It holds for other tasks.** With the searches of one model for one task in the description, the searches of the two others for other tasks showed the tool for 92.8% instead of 69.4%, for 27 kinds of tools. It was better for 26 and worse for none.
- **The result of the check says something about real searches.** Tools that are found by the six searches are also found for the tasks: the rank correlation is 0.74. The levels are alike too, with 51% of the six searches and 58% of those for the tasks. That a tool is found by the words of its own name says nothing: for the 1,000 tools, these words show it 98% of the time.

The tools are the first right one of each task that needs a single tool. Six of them are left out, because Claude Opus 5.6 had already seen searches for them. [`findable.mjs`](../benchmark/findable.mjs) and [`findable.py`](../benchmark/findable.py) print these numbers.

### All tools of a server

The tools of one server are alike, so with new words they also compete with each other. In the largest test, all 525 tools of 69 servers got six searches as examples at once. Three others, who had not seen them, searched for what 94 tasks need, and were shown a right tool 67% of the time instead of 57%, 78% instead of 64% and 66% instead of 54% ([all numbers](WRAP.md#what-it-brings)).

For your server, the command says what to expect. It tries each search of the file while the others of its tool are examples in the description. In 17 popular servers, that brings 0 to 17 points, and 8 on average. The searches of the file are more different from each other than those for real tasks: in the test with 76 tools, half of them as examples raised the other half from 51 to 62%, and the searches for the tasks from 58 to 76%.

Where the examples of two tools say the same, such as "save" and "memory" in all nine tools of the memory server, they do not tell the tools apart. Give each tool examples that only this one can serve.

### Keep the instructions short

An MCP server can send [instructions](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) about how to use it. Codex adds them to the text of every tool of the server, and searches there. So a long text makes these tools look alike: a word such as "issue" is then in all of them. And a tool with many words counts less than a short one of another server. Five of [17 popular servers](WRAP.md#what-it-brings) send instructions. For the two tools of Context7, they help: it is 67% with its 302 words, and 58% without. In the others, they hide tools. How often Codex shows the right one:

| Server | Words | Without them | First 25 words | First 50 | All | As many other words |
|---|---:|---:|---:|---:|---:|---:|
| Firecrawl | 414 | 83% | 82% | 80% | 65% | 46% |
| Supabase | 186 | 58% | 55% | 53% | 44% | 27% |
| Sentry | 169 | 88% | 84% | 78% | 76% | 72% |
| Postman | 25 | 85% | 83% | 83% | 83% | 82% |

In the last column, nobody searches for the words, so only the length counts. The `bm25` crate, which Codex uses, gives the same numbers, at most a point apart. Of the other 17 searches, only that of Pi reads the instructions. It weighs them on their own, and there they change little: from 1 point less to 4 points more.

So say in one or two sentences what the server is for and when to use it, since agents show this to the model. What belongs to one tool is better in its description. The command names the instructions when they cost 3 points or more, and [`instructions.mjs`](../benchmark/instructions.mjs) prints this table.

### If the server is not yours

You cannot change the descriptions of a server that somebody else makes, but there are two ways to use examples all the same:

- **[`toolcue wrap`](WRAP.md)** adds them on the way to your agent. For popular servers it takes one line in the settings of the agent, and for all others a file with your searches.
- **The [MCP gateway](../README.md#mcp-gateway)** of `toolcue`, for clients without a tool search, puts them only into its own index. The model does not see them, so they cost no tokens. It knows the popular servers too, and reads the `"searches"` of the same file.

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
- uses: AbderrhmanAbdellatif/toolcue@v0.17.0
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

The rules are written again in TypeScript, from the source of these versions, December 2026. On 2 January 2027 the newest versions still had the same ones:

| Search | Shows | Ranks by | Reads, besides name and description |
|---|---:|---|---|
| [Codex](https://github.com/openai/codex/blob/2c3aa99/codex-rs/core/src/tools/handlers/mcp.rs), MCP tools | 8 | BM25 | server, title, parameter names, instructions of the server |
| [OpenCode](https://www.npmjs.com/package/@opencode/codemode) 2.6.7, code mode | 10 | BM25 | server, parameter names |
| [Pi](https://www.npmjs.com/package/@earendil-works/pi-codemode) 1.11.0 | 8 | words found, then BM25 | server, parameters, instructions of the server |
| [MCP adapter for Pi](https://www.npmjs.com/package/pi-mcp-adapter) 7.0.1 | 12 | points for words | server |
| [Qwen Code](https://github.com/QwenLM/qwen-code/blob/abeddfb/packages/core/src/tools/tool-search.ts) | 5 | points for words | server |
| [zeroclaw](https://github.com/zeroclaw-labs/zeroclaw/blob/501339c/crates/zeroclaw-tools/src/mcp_deferred.rs) | 5 | points for words | server, parameter names |
| [nanobot](https://github.com/HKUDS/nanobot/blob/8fc6c57/nanobot/agent/tools/tool_search_index.py) | 5 | BM25 | server, parameters |
| [LibreChat](https://www.npmjs.com/package/@librechat/agents) 4.2.41 | 5 | BM25, with a threshold | server |
| [Ratel](https://crates.io/crates/ratel-ai-core) 0.12.0-rc.7 | 5 | BM25 | parameters |
| [LangChain](https://pypi.org/project/langchain/) 1.7.1, `BM25ToolRetriever` | 5 | BM25 | server, parameter names |
| [Pydantic AI](https://pypi.org/project/pydantic-ai/) 2.84.0, `keywords` | 10 | words counted | |
| [FastMCP](https://pypi.org/project/fastmcp/) 4.2.12, `BM25SearchTransform` | 5 | BM25 | server, parameters |
| [LiveKit Agents](https://pypi.org/project/livekit-agents/) 1.9.7, `BM25SearchStrategy` | 5 | BM25 | parameters |
| [Haystack](https://pypi.org/project/haystack-ai/) 3.6.0, `SearchableToolset` | 3 | BM25L | |
| [AI SDK](https://www.npmjs.com/package/ai) 7.1.20, `toolSearch()` | 5 | points for words | |
| [Mastra](https://www.npmjs.com/package/@mastra/core) 1.91.0, `ToolSearchProcessor` | 5 | BM25 and points for the name | server |
| [Strands Agents](https://www.npmjs.com/package/@strands-agents/sdk) 1.30.0, TypeScript | 5 | BM25 | server |
| [TanStack AI](https://www.npmjs.com/package/@tanstack/ai) 1.17.0 | 10 | BM25 | |

Each was compared with its original on 940 searches and requests, for the tools of OTS-MCP-1k and of LiveMCPBench. The originals ran their own code. Three cannot be called alone: for Codex, the rule of [`methods.rs`](../benchmark/src/methods.rs) ran, for Qwen Code that of [`others.mjs`](../benchmark/others.mjs), and for zeroclaw the copy of its source in [tool-search-benchmark](https://github.com/AbderrhmanAbdellatif/tool-search-benchmark/tree/main/searches/zeroclaw).

- All but Codex and Ratel give the same tools in the same order.
- Codex and Ratel do for 98%. They first write every script in Latin letters, sign by sign, and some of the tools are described in Chinese. The check only does this for accents. For 211 requests in Chinese, they find other tools than the check says.
- OpenCode and LibreChat list tools by name when a search has no word that they can read. For LibreChat, that is every search without Latin letters. The check counts this as nothing found.
- The rules of zeroclaw and nanobot are from their main branches of 27 and 31 December 2026, and not yet in a release. nanobot 0.5.1 has the same rule, but does not split Chinese and Japanese. Some of the tools are described in Chinese, so its results are others for 140 of the 940 searches.

[`ported.mjs`](../benchmark/ported.mjs) makes this comparison, and `npm test` repeats a part of it.

`toolcue` itself is not among the 18, because a check should not grade by the search of its author. Three others have something by the same author: [the ranking of TanStack AI](https://github.com/TanStack/ai/pull/2671) since 1.17.0, [the last change](https://github.com/zeroclaw-labs/zeroclaw/pull/13724) to that of zeroclaw, and, as co-author, [the pairs of Chinese characters](https://github.com/HKUDS/nanobot/pull/7766) in that of nanobot. They are here because these projects use them.

The tools of the other servers come from [LiveMCPBench](https://github.com/icip-cas/LiveMCPBench) (Apache-2.0). If one of its servers has the same tools as yours, it is left out.

## What it does not say

- **Closed searches are not in it.** How Claude Code, Cursor and others search is not published. The maker of an MCP server for IDA has [looked at what they do](https://www.babush.me/how-agents-search-mcp-tools.html). The searches of the Claude and OpenAI APIs run on their servers.
- **Searches by meaning are not in it.** For them, missing words matter less, but [examples helped them too](#what-helps).
- **To be shown is not to be used.** Whether the model then takes the tool, and fills in its parameters, needs tests with a model.
- **The percentage depends on the searches in your file and on the other tools.** Use it to compare versions of your server, and not to compare servers whose searches somebody else wrote.
- **All models in the test above are from one maker.** Others may use other words.
