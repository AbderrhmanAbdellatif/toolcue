# Let your agent find the tools of any MCP server

An agent with many MCP servers does not show all their tools to its model. The model searches for them, mostly by words. If the description of a tool lacks the words that the model tries, the tool stays unused. You cannot change the descriptions of a server that somebody else makes, but `toolcue wrap` can, on their way to your agent.

- [Start](#start)
- [What it brings](#what-it-brings)
- [Popular servers](#popular-servers)
- [All other servers](#all-other-servers)
- [Learn from your past sessions](#learn-from-your-past-sessions)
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

Before you change several servers at once, run `npx -y toolcue@0.13.0 --version` once. Agents start their servers at the same moment, and before npm 11.6.1 several `npx` that install one package at once can break its cache.

It needs Node 20 or newer, no model and no key. It starts the server, passes everything on, and sends nothing to anybody else. In the log of the server, it says how many tools have examples. It sees the variables and the messages of the server, so if you fix the versions of your servers, fix this one too: `toolcue@0.13.0`.

## What it brings

[LiveMCPBench](https://github.com/icip-cas/LiveMCPBench) has 525 tools of 69 servers, 94 tasks, and the tools that each task needs. Claude Opus 5.6 wrote six searches for each tool, and saw only the definitions. Then all 525 tools had them as examples, so they also competed with each other. How often do the [tool searches of 18 open agents and frameworks](CHECK.md#what-is-repeated-and-how-exactly) show a tool that is needed?

| Who searches | As the servers are | With examples | Gain, with 95% interval |
|---|---:|---:|---:|
| An agent with Claude Sonnet 4, 276 searches of a run that LiveMCPBench published | 55.3% | 66.0% | 10.7 (8.1 to 13.4) |
| Claude Sonnet 5.6, for the 94 tasks | 63.8% | 78.1% | 14.4 (10.7 to 18.1) |
| Claude Haiku 5.5, for the 94 tasks | 52.9% | 65.2% | 12.3 (9.0 to 15.8) |

![For each of 18 tool searches, how often it shows a needed tool: between 19 and 72% with the descriptions as they are, and between 53 and 79% with examples](examples.svg)

- **Each of the 18 finds more, in all three tests.** Codex goes from 62 to 73%, from 71 to 85% and from 60 to 71%.
- **Searches by meaning find more too.** Three small embedding models had no part in it, and gain 4 to 8 points.
- **One server is enough.** If only one of the 69 has examples, its own tools are shown for 70% instead of 57% of the searches that need them. The tools of the others lose a tenth of a point.

These are servers of 2025. For servers of today, there are no such tasks. The [check](CHECK.md) can only try each of the known searches while the others of its tool are examples:

| Server | Tools | Mean of the 18, as it is | With examples | Codex, as it is | With examples |
|---|---:|---:|---:|---:|---:|
| Chrome DevTools 1.17.0 | 38 | 50% | 62% | 53% | 70% |
| CircleCI 0.21.0 | 13 | 68% | 72% | 70% | 74% |
| Context7 4.9.20 | 2 | 63% | 63% | 67% | 67% |
| Exa 3.7.0 | 2 | 26% | 32% | 25% | 33% |
| Filesystem 2.6.0, of the MCP project | 18 | 46% | 54% | 54% | 57% |
| Firecrawl 3.47.0 | 41 | 72% | 74% | 65% | 73% |
| Git 2026.12.25, of the MCP project | 15 | 43% | 56% | 67% | 78% |
| Heroku 1.3.0 | 35 | 54% | 57% | 66% | 70% |
| Jira and Confluence, [mcp-atlassian](https://github.com/sooperset/mcp-atlassian) 0.24.11 | 98 | 44% | 53% | 54% | 64% |
| Memory 2.2.4, of the MCP project | 9 | 24% | 33% | 35% | 43% |
| MongoDB 3.6.0 | 27 | 55% | 63% | 68% | 75% |
| Notion 2.7.0 | 24 | 38% | 55% | 50% | 70% |
| Playwright 0.0.88 | 25 | 51% | 63% | 54% | 69% |
| Postman 2.15.0 | 42 | 74% | 78% | 83% | 86% |
| Sentry 4.9.0 | 86 | 76% | 81% | 76% | 81% |
| Supabase 0.23.0 | 37 | 55% | 64% | 44% | 66% |
| Tavily 0.2.22 | 5 | 26% | 37% | 23% | 37% |
| **Mean** |  | **51%** | **59%** | **56%** | **65%** |

GitHub's server needs an account to start. With the 158 definitions in its repository, it is 41% and 50%, and in Codex 46% and 60%.

The table does not say which server is best. One model wrote all searches, for Sentry after it had read the requests in Sentry's own evals, and some of the 525 other tools do the same as those of a server. [`known.mjs`](../benchmark/known.mjs), [`known.py`](../benchmark/known.py) and [`whole.mjs`](../benchmark/whole.mjs) print these numbers.

## Popular servers

`toolcue` knows 6,772 searches for 1,212 tools of [88 servers](../python/toolcue/searches), among them:

- **Development:** GitHub, GitLab, Git, Sentry, CircleCI, Postman, Docker, Kubernetes, Heroku, Context7, DeepWiki, npm, Maven, shadcn/ui, Magic UI, Ant Design
- **Browsers and the web:** Playwright, Chrome DevTools, Puppeteer, Firecrawl, Tavily, Exa, Brave Search, DuckDuckGo, Fetch
- **Work:** Slack, Jira and Confluence, Notion, Excel, Word, PowerPoint, PDF, Filesystem, Desktop Commander
- **Data:** Supabase, MongoDB, Data.gov, Yahoo Finance, charts by AntV
- **Knowledge:** Memory, Basic Memory, Wikipedia, arXiv, PubMed and ClinicalTrials.gov, Hacker News, OpenStreetMap, weather, time

It recognizes a server by the names of its tools, so it does not matter how the server is started. At least half of the tools must be known, and so many that it is no chance ([the rule](../js/src/check/known.ts)). Each file says which server it is for.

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

Claude Code, Codex and Pi keep their sessions as files on your computer. There is what your agent searched for and what it said right before it called a tool of an MCP server, and it will say much the same when it needs this tool again. `learn` takes these words from the files, and `toolcue wrap` adds those that the tool itself does not say to its description. It works for every server, also for one that nobody else has, and you write nothing.

```text
Claude Code: 412 calls of MCP tools in 61 sessions, 97 tool searches, 58 showed a tool that was called next

Words for 23 tools of 4 servers:
  tickets: 9 tools
    create_ticket: report bug; file crash
    close_ticket: resolve support request
```

These numbers are only an example. In a test, it goes like this. [LiveMCPBench](https://github.com/icip-cas/LiveMCPBench) has published what an agent with Claude Sonnet 4 said, searched for and called in 93 tasks. A tenth of the tasks is new, and the sessions of all others are the past, ten times. How often do the 18 tool searches show a tool that a new task needs?

| Who searches | As the servers are | After `learn` | With the examples of `wrap` | And after `learn` |
|---|---:|---:|---:|---:|
| The same agent, 276 searches | 55.3 | 59.2 | 66.0 | 67.9 |
| Claude Sonnet 5.6, for the 94 tasks | 63.8 | 66.6 | 78.1 | 79.2 |
| Claude Haiku 5.5, for the 94 tasks | 52.9 | 57.1 | 65.2 | 68.6 |

The gain without examples is 3.9 (1.3 to 6.5), 2.9 (1.6 to 4.1) and 4.2 (2.2 to 6.4) points, with 95% intervals in brackets. On top of the examples it is 1.9 (-0.4 to 4.7), 1.1 (0.1 to 2.0) and 3.4 (1.5 to 5.4). In this test, each task is another one. If yours are more alike, there may be more to learn, but this is not measured. [DESIGN.md](DESIGN.md#what-past-sessions-teach) says how the words are chosen and what each part brings, and [`learned.mjs`](../benchmark/learned.mjs) prints the numbers.

**What it reads.** The sessions of the last 90 days, and later only what is new since the last time:

| Agent | Files |
|---|---|
| Claude Code | `~/.claude/projects`, or `projects` in `CLAUDE_CONFIG_DIR`. Claude Code deletes them after 30 days, if you did not change that |
| Codex | `~/.codex/sessions` and `archived_sessions`, or those in `CODEX_HOME` |
| Pi | `~/.pi/agent/sessions`, or `sessions` in `PI_CODING_AGENT_DIR` |

`--agent codex` reads those of one agent. Other agents are not read. The [MCP gateway](../README.md#mcp-gateway) learns by itself.

**What it keeps.** Sessions are private, so only general words get out of them: those of [a list](../js/data/words.txt), and those in the names of the server's own tools. Names of people and customers, numbers, addresses, paths and keys stay behind, and so does any other word that is not on the list. Of a search it takes up to 12 words, of what the agent said up to six, and each description gets three such phrases at most. They are in `~/.toolcue/learned.json`, or in the folder of `TOOLCUE_HOME`, and only you can read them. Change the file as you like, or delete it to start again. `learn` sends nothing to anybody. The model gets the words with the descriptions, and so words from the sessions of one agent also reach the models of the others.

One thing can get through: a name that is also an everyday word, such as Bill, if the agent wrote it in small letters, or in a few words that all start with a capital. So look at the file before you give it to somebody.

**Every day by itself.** `npx toolcue learn --daily` learns now, and then once a day in the background, when your agent starts a server behind `wrap`. With `--agent`, it goes on with that one only. For an end to that, write `"daily": false` in the file.

An agent also speaks about what it has read, so a web page could get a word into a description. That is why there are no sentences, only a few general words after "For example:".

## What it changes

- **Descriptions** get the examples after their first paragraph, because some clients cut long descriptions at the end. They cost about 20 words for each tool, and words from your past sessions about 17 more for each tool that has some. A description of up to 1,024 characters does not grow beyond that: OpenAI's API refused longer ones for years.
- **Parameters with odd names**, such as `$meta` in four tools of the MongoDB server. Agents leave out the whole tool, or a model provider refuses the request, if a name is not made of up to 64 of `a-z`, `A-Z`, `0-9`, `_`, `.` and `-`. Such a parameter moves into the description of the object that has it, and the model can still use it.
- **Instructions**, if the entry of the server in your file has `"instructions"`. They are then in the place of those of the server. This helps in Codex, which adds them to the text of every tool: [short ones hide less](CHECK.md#keep-the-instructions-short). Read those of the server first, since the model no longer gets them.
- **The list**, if the entry has `"disabledTools": ["delete_ticket"]`. These tools are not shown to your agent.

Nothing else changes. Calls, results, errors and all other messages pass as they are.

## When you do not need it

- **Your agent shows all tools to its model.** Then the examples only cost tokens.
- **You use the [MCP gateway](../README.md#mcp-gateway).** It knows the same searches and learns from the calls, and the model does not see the words.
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
