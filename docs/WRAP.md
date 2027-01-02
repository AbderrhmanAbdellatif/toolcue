# Let your agent find the tools of any MCP server

An agent with many MCP servers does not show all their tools to its model. The model searches for them, mostly by words. If the description of a tool lacks the words that the model tries, the tool stays unused. You cannot change the descriptions of a server that somebody else makes, but `toolcue wrap` can, on their way to your agent. It also says there how to call a tool, if [calls of it keep failing](#calls-that-keep-failing).

- [Start](#start)
- [What it brings](#what-it-brings)
- [Popular servers](#popular-servers)
- [All other servers](#all-other-servers)
- [Learn from your past sessions](#learn-from-your-past-sessions): [the words](#the-words) and [calls that keep failing](#calls-that-keep-failing)
- [What it changes](#what-it-changes)
- [When you do not need it](#when-you-do-not-need-it)
- [What the numbers do not say](#what-the-numbers-do-not-say)
- [Add a server](#add-a-server)

## Start

In the settings of your agent, put `npx -y toolcue wrap --` before the command of the server. Everything else stays, also the variables:

```json
{
  "mcpServers": {
    "sentry": {
      "command": "npx",
      "args": ["-y", "toolcue", "wrap", "--", "npx", "-y", "@sentry/mcp-server"],
      "env": { "SENTRY_AUTH_TOKEN": "..." }
    }
  }
}
```

In the `config.toml` of Codex:

```toml
[mcp_servers.sentry]
command = "npx"
args = ["-y", "toolcue", "wrap", "--", "npx", "-y", "@sentry/mcp-server"]
```

A remote server needs a program that makes a local one of it, such as [`mcp-remote`](https://www.npmjs.com/package/mcp-remote), which also lets you sign in: `"args": ["-y", "toolcue", "wrap", "--", "npx", "-y", "mcp-remote", "https://example.com/mcp"]`.

The tools of the server then have examples of what agents search for:

> Shows the working tree status
> For example: which files have i changed; uncommitted changes; see modified files; is my repo clean; untracked files; what is not committed yet.

Before you change several servers at once, run `npx -y toolcue@0.16.0 --version` once. Agents start their servers at the same moment, and before npm 11.6.1 several `npx` that install one package at once can break its cache.

It needs Node 20 or newer, no model and no key. It starts the server, passes everything on, and sends nothing to anybody else. In the log of the server, it says how many tools have examples. It sees the variables and the messages of the server, so if you fix the versions of your servers, fix this one too: `toolcue@0.16.0`.

## What it brings

[LiveMCPBench](https://github.com/icip-cas/LiveMCPBench) has 525 tools of 69 servers, 94 tasks, and the tools that each task needs. Claude Opus 5.6 wrote six searches for each tool, and saw only the definitions. Then all 525 tools had them as examples, so they also competed with each other. How often do the [tool searches of 18 open agents and frameworks](CHECK.md#what-is-repeated-and-how-exactly) show a tool that is needed?

| Who searches | As the servers are | With examples | Gain, with 95% interval |
|---|---:|---:|---:|
| An agent with Claude Sonnet 4, 276 searches of a run that LiveMCPBench published | 56.7% | 66.8% | 10.1 (7.6 to 12.8) |
| Claude Sonnet 5.6, for the 94 tasks | 64.3% | 78.4% | 14.1 (10.6 to 17.8) |
| Claude Haiku 5.5, for the 94 tasks | 53.8% | 65.6% | 11.8 (8.5 to 15.2) |

![For each of 18 tool searches, how often it shows a needed tool: between 19 and 72% with the descriptions as they are, and between 53 and 79% with examples](examples.svg)

- **Each of the 18 finds more, in all three tests.** Codex goes from 62 to 73%, from 71 to 85% and from 60 to 71%.
- **Searches by meaning find more too.** Three small embedding models had no part in it, and gain 4 to 8 points.
- **One server is enough.** If only one of the 69 has examples, its own tools are shown for 70% instead of 58% of the searches that need them. The tools of the others lose a tenth of a point.

These are servers of 2025. For servers of today, there are no such tasks. The [check](CHECK.md) can only try each of the known searches while the others of its tool are examples:

| Server | Tools | Mean of the 18, as it is | With examples | Codex, as it is | With examples |
|---|---:|---:|---:|---:|---:|
| Chrome DevTools 1.17.0 | 38 | 50% | 62% | 53% | 70% |
| CircleCI 0.21.0 | 13 | 66% | 71% | 70% | 74% |
| Context7 4.9.20 | 2 | 60% | 61% | 67% | 67% |
| Exa 3.7.0 | 2 | 24% | 29% | 25% | 33% |
| Filesystem 2.6.0, of the MCP project | 18 | 45% | 52% | 54% | 57% |
| Firecrawl 3.47.0 | 41 | 71% | 74% | 65% | 73% |
| Git 2026.12.25, of the MCP project | 15 | 45% | 57% | 67% | 78% |
| Heroku 1.3.0 | 35 | 54% | 57% | 66% | 70% |
| Jira and Confluence, [mcp-atlassian](https://github.com/sooperset/mcp-atlassian) 0.24.11 | 98 | 44% | 53% | 53% | 64% |
| Memory 2.2.4, of the MCP project | 9 | 22% | 32% | 35% | 43% |
| MongoDB 3.6.0 | 27 | 55% | 63% | 68% | 75% |
| Notion 2.7.0 | 24 | 38% | 55% | 50% | 70% |
| Playwright 0.0.88 | 25 | 51% | 63% | 54% | 69% |
| Postman 2.15.0 | 42 | 75% | 79% | 83% | 86% |
| Sentry 4.9.0 | 86 | 77% | 82% | 76% | 81% |
| Supabase 0.23.0 | 37 | 55% | 64% | 44% | 66% |
| Tavily 0.2.22 | 5 | 25% | 36% | 23% | 37% |
| **Mean** |  | **50%** | **58%** | **56%** | **65%** |

GitHub's server needs an account to start. With the 158 definitions in its repository, it is 41% and 51%, and in Codex 46% and 60%.

The table does not say which server is best. One model wrote all searches, for Sentry after it had read the requests in Sentry's own evals, and some of the 525 other tools do the same as those of a server. [`known.mjs`](../benchmark/known.mjs), [`known.py`](../benchmark/known.py) and [`whole.mjs`](../benchmark/whole.mjs) print these numbers.

## Popular servers

`toolcue` knows 6,772 searches for 1,212 tools of [88 servers](../python/toolcue/searches), among them:

- **Development:** GitHub, GitLab, Git, Sentry, CircleCI, Postman, Docker, Kubernetes, Heroku, Context7, DeepWiki, npm, Maven, shadcn/ui, Magic UI, Ant Design
- **Browsers and the web:** Playwright, Chrome DevTools, Puppeteer, Firecrawl, Tavily, Exa, Brave Search, DuckDuckGo, Fetch
- **Work:** Slack, Jira and Confluence, Notion, Excel, Word, PowerPoint, PDF, Filesystem, Desktop Commander
- **Data:** Supabase, MongoDB, Data.gov, Yahoo Finance, charts by AntV
- **Knowledge:** Memory, Basic Memory, Wikipedia, arXiv, PubMed and ClinicalTrials.gov, Hacker News, OpenStreetMap, weather, time

It recognizes a server by the names of its tools, so it does not matter how the server is started. At least half of the tools must be known, and so many that it is no chance ([the rule](../js/src/check/known.ts)). Each file says which server it is for.

For two of them, Notion and Filesystem, it also knows a call that agents make again and again although it always fails ([more](#calls-that-keep-failing)).

## All other servers

For them, a model writes the searches. Your agent can do all of it: "Run `npx toolcue check -- node server.js` and follow what it says." Or do it yourself:

1. `npx toolcue check -- node server.js` lists the tools and prints a prompt. Give it to a model.
2. Put the answer into a file, next to how the server starts:

   ```json
   {
     "mcpServers": {
       "tickets": { "command": "node", "args": ["/home/me/server.js"] }
     },
     "searches": {
       "create_ticket": ["report a bug", "open support request", "file an issue"],
       "close_ticket": ["mark issue as done", "resolve support request"]
     }
   }
   ```

3. `npx toolcue check toolcue.json` says how often agents find the tools now, and how often with the examples.
4. Give your agent the file and the name of the server: `"command": "npx", "args": ["-y", "toolcue", "wrap", "/home/me/toolcue.json", "tickets"]`

Your own searches take the place of those that `toolcue` knows. An empty list leaves a tool without examples.

## Learn from your past sessions

```sh
npx toolcue learn
```

Claude Code, Codex and Pi keep their sessions as files on your computer. `learn` takes two things from them: [the words](#the-words) with which your agent looked for a tool, and what helps with [calls that keep failing](#calls-that-keep-failing). `toolcue wrap` puts both into the descriptions. It works for every server, also for one that nobody else has, and you write nothing.

```text
Claude Code: 412 calls of MCP tools in 61 sessions, 97 tool searches, 58 showed a tool that was called next

Calls that failed the same way in several sessions, and what helps:
  tickets, update_ticket: 9 calls in 4 sessions
    give `title` and `labels` as arguments of their own, not inside `fields`

Words for 23 tools of 4 servers:
  tickets: 9 tools
    create_ticket: report bug; file crash
    close_ticket: resolve support request
```

These numbers are only an example.

### The words

The files say what your agent searched for, and what it said right before it called a tool of an MCP server. It will say much the same when it needs this tool again. `learn` takes these words, and `wrap` adds those that the tool itself does not say to its description.

In a test, it goes like this. [LiveMCPBench](https://github.com/icip-cas/LiveMCPBench) has published what an agent with Claude Sonnet 4 said, searched for and called in 93 tasks. A tenth of the tasks is new, and the sessions of all others are the past, ten times. How often do the 18 tool searches show a tool that a new task needs?

| Who searches | As the servers are | After `learn` | With the examples of `wrap` | And after `learn` |
|---|---:|---:|---:|---:|
| The same agent, 276 searches | 56.7 | 60.5 | 66.8 | 68.6 |
| Claude Sonnet 5.6, for the 94 tasks | 64.3 | 67.3 | 78.4 | 79.5 |
| Claude Haiku 5.5, for the 94 tasks | 53.8 | 57.8 | 65.6 | 68.9 |

The gain without examples is 3.8 (1.2 to 6.4), 3.0 (1.7 to 4.3) and 4.0 (2.0 to 6.2) points, with 95% intervals in brackets. On top of the examples it is 1.8 (-0.5 to 4.5), 1.1 (0.1 to 2.0) and 3.3 (1.4 to 5.4). In this test, each task is another one. If yours are more alike, there may be more to learn, but this is not measured. [DESIGN.md](DESIGN.md#what-past-sessions-teach) says how the words are chosen and what each part brings, and [`learned.mjs`](../benchmark/learned.mjs) prints the numbers.

### Calls that keep failing

An agent starts each session with the definitions of its tools and nothing else. If one of them misleads it, it makes the same mistake every time, reads the error and tries again, and the next session knows nothing of that. `learn` looks at all calls of a tool together. What failed in two or more sessions and never worked is a mistake, and the call that worked afterwards shows what to do instead. `wrap` says so in the description:

> Notion | Update a block
> Learned from calls that failed: give the new content as an argument that is named after the type of the block, such as `paragraph` or `to_do`, not inside `type`.

This one is real, and `wrap` knows it without any session of yours. [Notion's server](https://github.com/makenotion/notion-mcp-server) says that the new content goes into a parameter `type`, and Notion's API refuses every such call. Users have [reported it since April](https://github.com/makenotion/notion-mcp-server/issues/271), and version 2.7.0 of December 2026 still says it.

How much is there to learn? [MCPMark](https://github.com/eval-sys/mcpmark-experiments) has published what six models of 2026 did in 127 tasks with the servers of Notion, GitHub, Playwright, Postgres and Filesystem. In 49 of the 52 runs that used this tool of Notion, the agent put the content into `type`, 194 times in all, and in 17 of them no later call of the tool worked. This was with an older version of the server.

In the test, a tenth of the tasks is new, and the runs of the same model in all others are the past, ten times. How many of the failed calls had a form that `learn` knew as a mistake? Calls that failed for a reason of another kind, such as a timeout, do not count.

| Agent | Failed calls | Known mistakes | Calls that worked, but have the form of a mistake |
|---|---:|---:|---:|
| Claude Fable 5 | 171 | 62 (36%) | 0 of 2,061 |
| DeepSeek V4 Pro | 166 | 41 (25%) | 0 of 3,058 |
| GPT-5.5 | 132 | 10 (8%) | 0 of 2,818 |
| GPT-5.6 Sol | 251 | 39 (16%) | 2 of 3,336 |
| Kimi K2.7 Code | 160 | 24 (15%) | 0 of 2,970 |
| Kimi K3 | 143 | 47 (33%) | 0 of 2,573 |
| **All six** | **1,023** | **223 (22%)** | **2 of 16,816** |
| Claude Sonnet 4, in the 95 tasks of LiveMCPBench | 124 | 25 (20%) | 0 of 394 |

- **Few tools make most of it.** 194 of the 223 are that one mistake with Notion. Of all other failed calls in these runs, 3 or 4 of 100 were known. The 25 in LiveMCPBench are all of one server for text files. So with most servers you will see nothing, and with one that misleads your agent you will see a lot.
- **It takes some sessions.** After 5 runs with a server, 8% were known, after 10 runs 16%, and after 20 runs 21%.
- **It does not take your own.** When each model learned from the runs of the other five instead, 238 calls were known, and 7 of 16,816 had the form of a mistake but worked. That is why `wrap` can know some already.
- **Calls in a script are not compared.** Codex can call tools from a script that it writes, and `learn` does not read the arguments there.
- **A failed call is not a failed task.** Most agents find the right way in the end, and a hint can only save the detour.

The table says which mistakes `learn` knew, not how many an agent then avoids. This was tried with the mistake in Notion's tool. Claude Code with Claude Sonnet 5.6 got ten small tasks on a page, such as renaming a heading, once with Notion's server 2.7.0 as it is and once behind `wrap`:

| Notion's server | Tasks with a wrong call | Tasks done | Turns | Cost |
|---|---:|---:|---:|---:|
| As it is | 10 of 10 | 10 of 10 | 61 | $0.74 |
| Behind `toolcue wrap` | **0 of 10** | 10 of 10 | 40 | $0.50 |

These are five tasks, each done twice, with one model and one tool. A stand-in took the place of Notion's API and refused what Notion refuses, and the cost is what Claude Code says. [`hints.mjs`](../benchmark/hints.mjs) repeats it without an account of Notion. If you run it with another model, please [tell what came out](https://github.com/AbderrhmanAbdellatif/toolcue/issues).

[DESIGN.md](DESIGN.md#what-failed-calls-teach) says what counts as a mistake and what each rule brings, and [`mistakes.mjs`](../benchmark/mistakes.mjs) prints the numbers.

### What it reads and keeps

**What it reads.** The sessions of the last 90 days. The words count only once, from what is new since the last time. A mistake shows only over several sessions, so the calls of all 90 days are read each time. 1 GB of files took between two and five seconds.

| Agent | Files |
|---|---|
| Claude Code | `~/.claude/projects`, or `projects` in `CLAUDE_CONFIG_DIR`. Claude Code deletes them after 30 days, if you did not change that |
| Codex | `~/.codex/sessions` and `archived_sessions`, or those in `CODEX_HOME` |
| Pi | `~/.pi/agent/sessions`, or `sessions` in `PI_CODING_AGENT_DIR` |

`--agent codex` reads those of one agent. Other agents are not read. The [MCP gateway](../README.md#mcp-gateway) learns the words by itself.

**What it keeps.** Sessions are private, so only general words get out of them: those of [a list](../js/data/words.txt), and those in the names of the server's own tools. Names of people and customers, numbers, addresses, paths and keys stay behind, and so does any other word that is not on the list. Of a search it takes up to 12 words, of what the agent said up to six, and each description gets three such phrases at most.

Of the calls that keep failing, it keeps the names of their arguments, if these are made of such words, too, and what kind of value was there, such as a list, a date or a full path. It never keeps the value, nor the text of the error. A hint is a fixed sentence with such names in it. Somebody else may have chosen such a name, as for a column of a table, so one of more than five words is left out, too. Nothing else that a server or a web page writes gets into a hint.

All this is in `~/.toolcue/learned.json`, or in the folder of `TOOLCUE_HOME`, and only you can read it. Change the file as you like, or delete it to start again. If a hint is wrong, write `""` in its place, and it stays away. A mistake is forgotten when such a call works, or 90 days after the sessions no longer show it. `learn` sends nothing to anybody. The model gets words and hints with the descriptions, and so what comes from the sessions of one agent also reaches the models of the others.

One thing can get through: a name that is also an everyday word, such as Bill, if the agent wrote it in small letters, or in a few words that all start with a capital. So look at the file before you give it to somebody.

**Every day by itself.** `npx toolcue learn --daily` learns now, and then once a day in the background, when your agent starts a server behind `wrap`. With `--agent`, it goes on with that one only. For an end to that, write `"daily": false` in the file.

An agent also speaks about what it has read, so a web page could get a word into a description. That is why there are no sentences, only a few general words after "For example:".

## What it changes

- **Descriptions** get hints and examples after their first paragraph, because some clients cut long descriptions at the end. Examples cost about 20 words for each tool, words from your past sessions about 17 more for each tool that has some, and hints, three at most, about 15 for each of the few tools whose calls keep failing. A description of up to 1,024 characters does not grow beyond that: OpenAI's API refused longer ones for years.
- **Parameters with odd names**, such as `$meta` in four tools of the MongoDB server. Agents leave out the whole tool, or a model provider refuses the request, if a name is not made of up to 64 of `a-z`, `A-Z`, `0-9`, `_`, `.` and `-`. Such a parameter moves into the description of the object that has it, and the model can still use it.
- **Instructions**, if the entry of the server in your file has `"instructions"`. They are then in the place of those of the server. This helps in Codex, which adds them to the text of every tool: [short ones hide less](CHECK.md#keep-the-instructions-short). Read those of the server first, since the model no longer gets them.
- **The list**, if the entry says which tools are on. `"disabledTools": ["delete_ticket"]` turns off some, `"enabledTools": ["get_*", "list_*"]` leaves only some on, where `*` stands for any letters, and `"readOnly": true` leaves only those that say that they change nothing. Your agent does not see the others. If it calls one all the same, or one that the server has not listed, `wrap` answers "Unknown tool", and the server never hears of it. Before 0.15.0, such a call went through, and `npx toolcue doctor` says if an older `wrap` is in your settings.

Nothing else changes. All other calls, results, errors and messages pass as they are. Only if the entry says which tools are on, a message that is no JSON stays back, since nobody can say what a server reads in it.

## When you do not need it

- **Your agent shows all tools to its model.** Then the examples only cost tokens. The hints can still help: `npx toolcue learn` says whether there are any for your servers.
- **You use the [MCP gateway](../README.md#mcp-gateway).** It knows the same searches and learns from the calls, and the model does not see the words. It shows the hints for popular servers, but does not learn any.
- **The server is yours.** Then put [examples into the descriptions](CHECK.md#what-helps), so everybody has them.

## What the numbers do not say

- **How it is in Claude Code, Cursor and other agents whose search is not published.** The [documentation of Claude Code](https://code.claude.com/docs/en/mcp#scale-with-mcp-tool-search) says that its tool search reads the descriptions, and asks the makers of servers to put the words that Claude would search for near the start. It also says that Claude gets the names of all tools at the start. So Claude can ask for a tool by its name ([an example](https://flaviocopes.com/ai-glossary/tool-search/)), and then the words of the description do not matter. `npx toolcue learn` counts only searches by words, so it shows how often they happen on your computer.
- **Whether the agent then does more tasks.** A tool that is shown can still be the wrong one, or be used in a wrong way. [A study](https://arxiv.org/abs/2602.14878) rewrote the descriptions of MCP tools completely, which is much more than some examples: agents then did more tasks, 5.85 points in the median, but took 67% more steps, and did worse in a sixth of the cases.
- **How it is with models of other makers.** All who searched here are Claude models. The [test with single tools](CHECK.md#one-tool-among-1000) says the same with its limits.

## Add a server

A file in [`python/toolcue/searches`](../python/toolcue/searches) is all it takes, so please send one for a server that you use or make:

1. Run `npx toolcue check -- ...` with the command of the server, and let a model answer the prompt. Real searches are better: if you use the server, `npx toolcue learn` puts the words of yours into `~/.toolcue/learned.json`.
2. Save the answer as `NAME.json`, with a link to the server as `"about"`. If it starts without an account, add how, with a fixed version, under `"mcpServers"`, so that others can repeat the check.
3. `npm test` in `js` makes sure that each search is short, plain, and in the file only once for its tool.

A search has two to seven words. It says what a user wants, in words that the definition lacks, and fits only this tool of the server.
