# Changelog

This project follows [Semantic Versioning](https://semver.org). While it is below 1.0, a change of ranking or of the minimum Rust version comes with a new minor version.

## 0.17.0

The library and the MCP gateway are those of 0.15.0. What changes is the command `toolcue check`.

- **`toolcue check`: nanobot in place of rig.** The tool search of rig was a plugin for its tests, never in a package, and is [deleted](https://github.com/0xPlaygrounds/rig/pull/3946) since 27 December 2026. That of [nanobot](https://github.com/HKUDS/nanobot) is in its releases: BM25 over the names, the descriptions and the parameters, where two words in a row count as one more word. Your result can change a little: for [17 popular servers](docs/WRAP.md#what-it-brings), it is between half a point lower and one and a half higher.
- All numbers in the docs that are means of these 18 searches are measured again.
- Benchmark: `ported.mjs` runs nanobot's own code, as in tool-search-benchmark.

## 0.16.0

The library and the MCP gateway are those of 0.15.0. What changes is the command `toolcue check`.

- **`toolcue check` repeats the newest searches of TanStack AI, FastMCP and zeroclaw.** TanStack AI ranks with BM25 since 1.17.0 and no longer counts equal words, FastMCP 4.2.12 also reads a name such as `sendEmail` as two words, and zeroclaw ends a word where Chinese meets other letters. So your result can change although your server is the same: for [17 popular servers](docs/WRAP.md#what-it-brings), it is between 4 points lower and 1 higher. If you use `--min` in CI, look at the new number first. The means in `doctor` change in the same way.
- All numbers in the docs that are means of these 18 searches are measured again.
- The comparison with other tool searches has [a repository of its own](https://github.com/AbderrhmanAbdellatif/tool-search-benchmark), where one command repeats each row. The README says what it shows.
- Benchmark: `ported.mjs` also compares zeroclaw with its original.

## 0.15.1

The code is that of 0.15.0.

- The first example of the README asks in English, Chinese and Arabic, and shows what it finds.
- The [MCP gateway](README.md#mcp-gateway) is in the official [MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.AbderrhmanAbdellatif/toolcue`, so that clients and directories that read from there can show it. Each release brings the entry up to date.

## 0.15.0

This version is about using `toolcue` where rights, secrets and proof matter. The [security architecture](docs/SECURITY_ARCHITECTURE.md), the [threat model](docs/THREAT_MODEL.md), [what is kept](docs/PRIVACY.md) and a [checklist for production](docs/DEPLOYMENT.md) are new, and [SECURITY.md](SECURITY.md) says how to report a problem.

**Update if you rely on one of these**, because 0.14.0 did not hold them back:

- **Tools that are off could still be called behind `toolcue wrap`.** `"disabledTools"` and the like took them out of the list, but a call by name reached the server. Now it is refused. `npx toolcue doctor` says if an older `wrap` with such settings is in those of your agent.
- **An error of the MCP gateway could show a key.** If the address of a server had a key in it, the text of the error had it too, for the model and for the log. Now errors are without the secrets of the settings, and results of tools are without the keys that the settings give to their server.
- **`lessons.jsonl` could be read by every user of the computer.** A new one can only be read by you. For one that is there already, `chmod 600 lessons.jsonl` does the same.
- **A server could keep `toolcue doctor` busy without an end**, with an error that is one very long word. Now `doctor` reads only the two ends of an error, which are all that it shows. And a remote server that keeps its answer open for ever no longer keeps `doctor` and `check` from ending.

New in the [MCP gateway](README.md#mcp-gateway):

- **Rights:** `"enabledTools"` names the tools that are on, `"readOnly": true` leaves only those that say that they change nothing, and a `*` in a name stands for any letters. What is off is neither found nor called. `toolcue wrap` knows the same settings.
- **Guests:** the tools of a server with `"guest": true` come after those of the others and push none of them out, whatever its definitions say. Five foreign tools that had the words of a search filled all five places before.
- **Accepted definitions:** `--accept` writes the definitions of all tools into a file for you to read, and with `--lock` a tool that is new or has changed is held back until you accept it.
- **A log of calls:** `--audit` says which tool was found, called or refused, when, and how it ended. It has no values of arguments. If it cannot be written, nothing is called.
- **What nobody needs:** `--review` compares this log with the tools that are on. It prints which ones may change something and were never used, and the `"enabledTools"` without them. In public runs of six models, what the first 20 sessions with a server used, and all that only reads, was enough for 97% of the calls in new projects ([numbers](docs/BENCHMARK.md#how-long-to-log-before-you-turn-tools-off)).
- **`--reading-tool`** gives the model a tool that calls only tools that change nothing. Your client can allow it for good and still ask about all others.
- **`--keep 90`** forgets searches after 90 days, and `TOOLCUE_TOKENS_KEY` encrypts the kept sign-ins.
- The log says when the address of a server starts with `http` and leads out of the computer, because others in the network can then read what is sent.
- `--search` no longer stops at a sign that the terminal has no letter for, as it can happen on Windows.
- A call for a server that is still starting, or that does not start, now says so. Before, the model was told that there is no such tool.
- Signs that nobody sees are taken out of definitions, and a server that lists tools without an end, or huge ones, no longer fills the memory. In a test, 0.14.0 had taken more than 300 MB after 21 seconds and given no answer, and now the answer comes after 2 or 3. A server that says without an end that its tools have changed no longer keeps a processor core busy.

In the library, in all three languages:

- **Tools that a filter hides no longer decide which others are found.** If only hidden tools had a word, a search did not look for its longer and shorter forms.
- **`search_all`: a tool that has the words of all lines takes one place and pushes no other back.** With such a tool among those of LiveMCPBench, a needed one was gone for 28% of the requests, and now for 15% ([numbers](docs/BENCHMARK.md#a-tool-that-wants-to-be-found)).
- **Many users.** The packages for frameworks kept the indexes of eight lists of tools. With nine or more users that have different tools, every search made its index again: 25 milliseconds for 700 tools, and now 0.7.
- **Changes in large catalogs.** To take out a server and put it in again takes 7 milliseconds instead of 32 among 100,000 tools. In JavaScript, the first search after a change takes 0.1 milliseconds instead of 1.2 among 1,000 tools.

`search` gives the same results as before, to the last bit, for all 12,905 requests of the benchmarks. `search_all` gives another first five for 63 of them. One of these loses a needed tool, and none gains one.

Benchmark: [`tasks.py`](benchmark/tasks.py) lets a model do whole tasks with all tools, or with those of nine searches: [with a search it reads much less, and does not always do more](docs/BENCHMARK.md#whole-tasks-with-a-small-model). [`translated.py`](benchmark/translated.py) asks the same in seven languages, [`allowed.py`](benchmark/allowed.py) looks at users with few rights, [`pushy.py`](benchmark/pushy.py) at a tool that wants to be found, [`crowded.py`](benchmark/crowded.py) at what larger catalogs do to the results, [`rights.py`](benchmark/rights.py) at how long to log before you turn tools off, and `scale` at the time that up to a million tools take. [`hinglish.mjs`](benchmark/hinglish.mjs) is new too: it asks in [Hindi that is written in Latin letters and mixed with English](docs/BENCHMARK.md#hindi-in-latin-letters-mixed-with-english). A [job](.github/workflows/audit.yml) looks for known problems in the dependencies every week.

## 0.14.0

- **`npx toolcue learn` now also finds calls that keep failing, and `toolcue wrap` tells your agent what helps.** An agent that a definition misleads makes the same mistake in every session. If a way to call a tool failed in several sessions and never worked, `learn` compares these calls with those that worked afterwards, and the description then says so, such as "give `labels` as a list, not as text". It works for every server, without a model. In 759 public runs of six models of 2026, 223 of the 1,023 failed calls were a mistake that `learn` knew from other runs of the same model, and of 16,816 calls that worked, 2 looked like one. 194 of the 223 are one mistake with one tool of Notion's server, so with most servers there is little to learn. But the hint for this one works: in ten small tasks, Claude Sonnet 5.6 made the mistake each time without `wrap`, and never behind it. [What it finds, and what the numbers do not say](docs/WRAP.md#calls-that-keep-failing), and [how it decides](docs/DESIGN.md#what-failed-calls-teach).
- **`wrap` and the MCP gateway know two such mistakes from the start.** The definition of `API-update-a-block` in Notion's server has a parameter that Notion's API refuses, still in version 2.7.0. The agent used it in 49 of the 52 public runs with this tool. The Filesystem server refuses `head` and `tail` in one call.
- **It keeps names and kinds of arguments only**, never what was in them, and never the text of an error. A hint is a fixed sentence with such names in it.
- `learn` prints which calls keep failing, and now reads all sessions of the last 90 days each time. `doctor` names the tools whose calls keep failing, and offers `wrap` for their servers.
- What an agent says before it repeats a call that has just failed no longer teaches words.
- `doctor` said of servers behind `toolcue@0.12.0 wrap` that it does not add the words of your past sessions. It does.
- Benchmark: [`mistakes.mjs`](benchmark/mistakes.mjs) and [`runs.py`](benchmark/runs.py), which downloads the public runs, are new. So is [`hints.mjs`](benchmark/hints.mjs), which lets your Claude Code work with Notion's server and counts how often it makes the mistake with and without `wrap`.

The library is that of 0.13.0, in all three languages. The npm package grows from 247 to 255 KB. Nothing of it gets into a bundle.

## 0.13.0

- **Thai, Lao, Khmer and Burmese.** They are written without spaces between words, and a word was only found at the start of a phrase. Now they are split into pairs of characters, like Chinese. With the same requests in 52 languages and 60 made-up tools, the right tool is among the first five for 68% of the requests in Thai instead of 52%, for 64% in Khmer instead of 52%, and for 71% in Burmese instead of 61%. In English it is 67%. Lao is not in this test. [All numbers](docs/BENCHMARK.md#the-same-requests-in-52-languages).
- **Vietnamese, Greek and Russian, with and without their marks.** "thoi tiet" finds "thời tiết", "καιρος" finds "καιρός", and "отчет" finds "отчёт", as "meteo" already found "météo". When people type without marks, the right tool is among the first five for 71% of the requests in Vietnamese instead of 57%, and for 63% in Greek instead of 31%.
- **A word with a mark is no longer taken for an English one.** "iş" (job in Turkish), "thêm" (add in Vietnamese) and "thé" (tea in French) were dropped like "is", "them" and "the", and a search for them alone found nothing.
- **One letter, two ways to write it.** Unicode has "が", "날" and "ờ" as one character each, and also as a letter and its marks. A search in one form now finds a tool in the other.
- Benchmark: [`languages.mjs`](benchmark/languages.mjs) is new.

This changes the results for these languages only, and a little for others with accents: 29 of the 52 languages have the same results as before, and in none does the right tool leave the first five for more than 0.2% of the requests. Of 12,905 requests of the other benchmarks, 47 get another list, and one of them loses its tool. A search takes up to 4% longer, and the npm package keeps its 15 KB.

## 0.12.0

- **Your agent's past sessions teach it to find tools: `npx toolcue learn`.** Claude Code, Codex and Pi keep their sessions as files on your computer. `learn` takes the words that your agent used right before it called a tool of an MCP server, and `toolcue wrap` adds those that the tool's own description lacks. It works for every server, and you write nothing. In a test with what an agent did in 93 tasks, the tool searches of 18 agents and frameworks then showed a needed tool of new tasks 3 to 4 points more often, and 1 to 3 more on top of the examples that `wrap` already has. [How to use it, what it reads and what it keeps](docs/WRAP.md#learn-from-your-past-sessions), and [how it chooses](docs/DESIGN.md#what-past-sessions-teach).
- **It keeps general words only**, from a list without names. Numbers, paths and keys stay out. It sends nothing to anybody, and `~/.toolcue/learned.json` is yours to read, change and delete.
- **With `--daily` it goes on by itself**: once a day, when a server behind `wrap` starts.
- `doctor` says for how many tools of a server your past sessions have words, offers `wrap` for such servers too, and names an older `wrap` that does not add the words.
- Benchmark: [`learned.mjs`](benchmark/learned.mjs) is new, and `prepare.py` also keeps the sessions of the agent that LiveMCPBench recorded.

The library is that of 0.7.0, in all three languages. The npm package grows from 226 to 247 KB. Nothing of it gets into a bundle.

## 0.11.1

- **The commands that toolcue prints now name its version**, such as `npx toolcue@0.11.1 doctor --fix`. Under the plain name, `npx` may run an older copy that it kept, and an old one has no `doctor`.
- `doctor` now links to `docs/CHECK.md` and `docs/WRAP.md` on GitHub, at the tag of its version, because the npm package does not have these files.
- `check` gives the same numbers as 0.11.0.

The library is that of 0.7.0, in all three languages.

## 0.11.0

- **Which of your tools will your agent miss? `npx toolcue doctor` says so.** It reads the MCP settings of Codex, Claude Code, Claude Desktop, Cursor, VS Code, OpenCode and Pi, starts their servers, and says for each server how often a search shows its tools, which tools are seldom found, and which words their definitions lack. For Codex, OpenCode and Pi it repeats their own search; for the others the number is a guide. It needs no model and no key. [How it works](docs/CHECK.md#your-own-agent).
- **`--fix` puts `toolcue wrap` in for you**, before the commands of the servers where it helps. It shows each change, asks, and keeps a copy of the old file next to it.
- **What it reads, and what it leaves alone.** For Claude Code it also reads the servers of your plugins. `--fix` changes your own settings only: for a file of a project folder it says what to put there, and it leaves the servers of plugins and servers with a URL. Without `--fix` it changes no settings. It does not read claude.ai connectors, plugins that are not from a marketplace, other profiles of VS Code, or managed settings.
- **A folder's commands run only after your yes.** Your own servers start from your home folder. Servers of files in the current folder, and those of yours that use it, start after you say yes, or with `--project`. What it prints hides the values of `env` and of headers, and what looks like a key.
- `toolcue check --json` also says for each tool how often it is found with examples (`withExamples`). Its other numbers are those of 0.10.0.
- [docs/WRAP.md](docs/WRAP.md) now warns that several `npx` that install one package at the same moment can break its cache before npm 11.6.1, and says to run `npx -y toolcue@0.11.0 --version` once before you change several servers. `--fix` does this itself.

The library is that of 0.7.0, in all three languages. The npm package grows from 208 to 226 KB. Nothing of it gets into a bundle.

## 0.10.0

- **Your agent finds more tools of the servers that others make.** Put `npx -y toolcue wrap --` before the command of an MCP server, in the settings of your agent. It starts the server and passes everything on, but the descriptions get examples of what agents search for. With examples in all 525 tools of 69 servers, the tool searches of 18 agents and frameworks showed a needed tool more often in each of three tests: 66% instead of 55%, 78% instead of 64%, and 65% instead of 53%. The searches there were those of three models that had not seen the examples. [How to use it, and what the numbers do not say](docs/WRAP.md).
- **It knows 88 popular servers**, with 6,772 searches for 1,212 tools, among them those of GitHub, GitLab, Slack, Jira and Confluence, Notion, Supabase, Kubernetes, Playwright, Chrome DevTools and Sentry. For all others, `toolcue check` helps to write searches. Each server has [a file](python/toolcue/searches), and new ones are welcome.
- **The MCP gateway knows them too**, in its index only, so the model reads no word more. In the same tests, its search showed a needed tool for 73% instead of 63%, 81% instead of 72%, and 66% instead of 58%.
- **`toolcue check` says what examples would change.** It tries each search while the others of its tool are examples in the description, for the mean and for each agent. For the popular servers it needs no file any more. It also takes `"instructions"` and `"disabledTools"` from the entry of a server.
- `toolcue wrap` also helps with parameter names that make some agents leave out a tool, such as `$meta` in four tools of the MongoDB server.
- The files of `examples/check` are now in [python/toolcue/searches](python/toolcue/searches).
- On Windows, `check` passed an argument with a space that ends in a backslash, such as `C:\My Files\`, to the server wrongly.
- Benchmark: [`known.mjs`](benchmark/known.mjs) and [`known.py`](benchmark/known.py) are new, and `whole.mjs` has 17 servers of today.

The library is that of 0.7.0, in all three languages. The npm package grows by the searches, from 140 to 200 KB. Nothing of it gets into a bundle.

## 0.9.0

- **Instructions can hide tools, and `toolcue check` now says so.** Codex adds the instructions that an MCP server sends to the text of each of its tools, and searches there. In four servers, 25 words of them cost 1 to 4 points, and 169 to 414 words cost 12 to 18. The command compares the result with and without them, also with `--json`. [What to do about it](docs/CHECK.md#keep-the-instructions-short).
- **The MCP gateway finds tools by your words too.** It reads the `"searches"` that `toolcue check` uses from the same file. So the tools of servers that you cannot change are found better, and the model reads no word more. With six searches for each of 76 tools among 1,000, the tool was shown for 97% of the tasks that need it, instead of 90%. [How](docs/CHECK.md#if-the-server-is-not-yours).
- The servers of Sentry, Firecrawl and Postman are new in `examples/check`, and `"instructions"` can be in a file with `"tools"`.
- `toolcue check` showed Codex too good for servers that have the titles of their tools in `annotations` only, as Supabase's does: Codex reads `title` alone. There, it finds the right tool for 44% of the searches, not for 53%.
- Benchmark: [`instructions.mjs`](benchmark/instructions.mjs) is new, `whole.mjs` has nine servers, and `findable.mjs` also measures the search of the gateway.

The library is that of 0.7.0, in all three languages.

## 0.8.1

- `toolcue check` called a word missing that is in the definition with a capital inside, such as "github" for a tool that says "GitHub". It did so for 91 of the 525 public tools. The percentages were right and stay the same.

## 0.8.0

- **Do agents find your tools?** `npx toolcue check` is for people who make an MCP server. It tries searches for its tools in the tool searches of 18 open agents and frameworks, among 525 tools of other servers, and says which tools are not found, and which words they lack. It needs no model and no key. There is a GitHub Action too. [How it works](docs/CHECK.md).
- **What helps, measured.** With three examples of searches at the end of its description, a tool was shown for 91% of the tasks that need it, instead of 70%. That is the mean of 76 tools among 1,000, with the searches of two models that had not seen the tools. Three embedding models gained 6 to 9 points as well. When all tools of a server get examples, they gain less: 4 to 10 points in six servers, among them those of Notion and MongoDB. [All numbers](docs/CHECK.md#what-helps).
- MCP gateway: with a Python older than 3.11, `uvx "toolcue[mcp]"` took version 0.6.0, which has no gateway, and said that the package "does not provide any executables". Now it says which Python it needs, and the commands in the documentation use `uvx --python 3.13`, which gets one.
- Benchmark: `findable.mjs`, `findable.py`, `whole.mjs` and `ported.mjs` are new. zeroclaw has a new search on its main branch, which `toolcue check` already has and the tables do not.

The library is that of 0.7.0, in all three languages. The npm package is larger by the command and its 250 KB of tools. Nothing of it gets into a bundle.

## 0.7.0

- **Faster, with the same results.** For 1,000 tools, 0.6.0 → 0.7.0, measured in turns on the same machine:

  | | Make the index | Search, 3 words | Search, full question | Memory |
  |---|---:|---:|---:|---:|
  | Rust | 36 → 13 ms | 20 → 7 µs | 76 → 26 µs | 4.5 → 3.5 MB |
  | Python | 39 → 16 ms | 18 → 6 µs | 76 → 26 µs | as in Rust |
  | JavaScript | 101 → 25 ms | 43 → 33 µs | 238 → 107 µs | 21 → 4.4 MB |

  Among 10,000 tools, a short search takes 19 µs instead of 134 in Rust, 18 instead of 150 in Python, and 112 instead of 196 in JavaScript. All numbers are in [BENCHMARK.md](docs/BENCHMARK.md#speed-memory-and-size).
- **In the frameworks.** Each search wrote all tools as JSON to see whether they had changed. For 1,000 tools that took 3 to 33 milliseconds in Python and 1 to 3 in JavaScript. Now the tools are compared with a copy, which takes 0.2 to 0.6 milliseconds in Python and 0.3 to 1.3 in JavaScript.
- **MCP gateway.** `uvx "toolcue[mcp]" servers.json` is an MCP server in front of all your others, for every MCP client and without programming. The model gets two tools, `search_tools` and `call_tool`. It connects to local and remote servers, also with a sign-in in the browser, learns from the calls, and starts a server again that stopped. [How to use it](README.md#mcp-gateway).
- **Lessons in a file.** Python: `keep("lessons.jsonl")` of the searches for LangChain, Pydantic AI, FastMCP, LiveKit Agents, Strands Agents, Google ADK and the OpenAI Agents SDK reads what the file holds and adds what they learn from now on.
- LiveKit Agents: `ToolcueSearchStrategy` can learn too.
- [TOOL-SEARCHES.md](docs/TOOL-SEARCHES.md#how-long-it-takes) also says how long the searches of the 19 projects take, and the new `speed.mjs` and `speed.py` measure it.
- Benchmark: [`teach.py`](benchmark/teach.py) measures what an index that learned from the searches of one model does for another one.
- JavaScript: `add` says so when the name of a server is not a string.

What each tool gives and needs is now read when `suppliers` is called for the first time, and no longer when a tool is added. So the first call for a server with 1,000 tools takes about 7 milliseconds, and the later ones microseconds.

`search`, `search_all`, `suppliers`, `learn` and `explain` give the results of 0.6.0, to the last bit.

## 0.6.0

- **Four more frameworks.** Each gets a tool for the searches of the model, and loads what they find for its next step:
  - Strands Agents for Python: `ToolSearch` of `toolcue.strands`, a plugin. Install `toolcue[strands]`. The SDK has no tool search of its own in Python.
  - Google ADK: `ToolSearchToolset` of `toolcue.google_adk`. Install `toolcue[google-adk]`. ADK has none of its own in Python either.
  - OpenAI Agents SDK: `ToolSearch` of `toolcue.openai_agents`, for every model, and also for the tools of MCP servers. Install `toolcue[openai-agents]`.
  - TanStack AI: `toolSearch` of `toolcue/tanstack`, a middleware.
- `lessons` now also reads the messages of the Gemini API and of TanStack AI, and the events of Google ADK.
- [TOOL-SEARCHES.md](docs/TOOL-SEARCHES.md) compares the searches of 19 projects with the same tools and the same words. It adds Haystack, OpenCode, TanStack AI, LibreChat, Qwen Code and the MCP adapter for Pi to the benchmark, and three small embedding models. With the words of a model, OpenCode, Strands Agents and the embedding models are level with `toolcue`, and joined with it the latter find 2 to 3 points more. The page also says which parts of a word search matter, and how much more tools, whole servers and smaller catalogs change.
- Benchmark: the requests in another script than their tool were 121, and 18 of them were in Chinese like it and only had more Latin letters, for example in a web address. They are 103 now, and all numbers for them have changed: the request itself finds every needed tool for 8.7% instead of 19.0%, and the searches of Claude Opus 5.6 for 70.9% instead of 65.3%.
- Benchmark: [`outcomes`](benchmark/outcomes) has the outcome of every search for every task, so `intervals.py` prints the tables without a run.
- The tables of the README have the mean of three models.

The ranking is unchanged.

## 0.5.1

- `HOW_TO_SEARCH` has one more sentence: when the user writes in another language than English, the model adds some words in that language to each search. So an agent also finds tools that have no English name. Of 155 requests in Chinese for tools in Chinese, 70% get every needed tool in the first 5 instead of 5% with the searches of Claude Sonnet 5.6, and 59% instead of 4% with those of Claude Haiku 5.5. FastMCP, Pi and the MCP gateway use it by themselves.
- The README and [BENCHMARK.md](docs/BENCHMARK.md#small-open-models) say what small open models do with the text: the searches of Qwen2.5 3B and Gemma 4 E4B do not help, and it is better to search for the request as well.

`search` and `search_all` give the results of 0.5.0.

## 0.5.0

- **Tell the model how to search.** `HOW_TO_SEARCH` is a text for the description of a search tool. With it, the model writes a line for each tool that the task needs, with other words for the same. `search_all` takes all lines in one call, in JavaScript `searchAll`, and gives the same results in Rust, Python and JavaScript. With searches that Claude Opus 5.6 wrote, the requests that get every needed tool in the first 5 go from 59.5% to 82.0% on OTS-MCP-1k, from 18.1% to 48.9% on LiveMCPBench, and from 19.0% to 65.3% where request and tool are in different scripts. With those of Claude Sonnet 5.6 and Claude Haiku 5.5, which had no part in the library, it is 71.5% to 83.0%, 30.9% to 45.7% and 48.8% to 66.1%. Other word searches gain too: all numbers and their limits are in [BENCHMARK.md](docs/BENCHMARK.md#searches-that-a-model-wrote).
- FastMCP, Pi and the MCP gateway tell the model how to search by themselves. `ToolcueSearchTransform(how_to_search=...)` takes a text of your own. The README shows where to put the text in LangChain, Pydantic AI, LiveKit Agents, the AI SDK and the Claude API.
- In all integrations, each line of a search counts as a search of its own.
- LangChain: the scores of the hits are now shares of the best one, between 0 and 1.
- Benchmark: the searches of an agent that LiveMCPBench recorded. Its first search for a task found a needed tool in 59.1% of the cases, with an embedding model. With `toolcue`, the same searches find one in 71.0%.
- Benchmark: `agent.py` asks any model for its searches, also a local one, and measures them.

`search` gives the results of 0.4.0, to the last digit. A size-optimized Rust program that uses everything grows by 236 KB instead of 229 KB, and the npm package stays at 13 KB compressed.

## 0.4.0

- **Learning.** `index.learn(request, ...)` tells the index which tool answered a request, and later requests with some of the same words find this tool, also when its definition says none of them or is in another language. It needs no model, takes 10 to 20 microseconds, and gives the same results in Rust, Python and JavaScript. On nine datasets, learning from one half of the requests raises those of the other half that get every needed tool from 48.0% to 63.6%, or to 52.6% when it hears only of the tools that it found itself. Where it helps and where not is in [BENCHMARK.md](docs/BENCHMARK.md#learning).
- Python and JavaScript: `lessons` reads a finished chat and finds what there is to learn. It knows the messages of the Anthropic, OpenAI and Bedrock Converse APIs, of LangChain, Pydantic AI, the AI SDK and Strands Agents.
- Searches that can learn: `ToolcueToolRetriever` for LangChain, the new `ToolcueSearch` for Pydantic AI, `createSearch` for the AI SDK, `createSearchStrategy` for Strands Agents, and `ToolcueSearchTransform` for FastMCP.
- The MCP gateway learns by itself and can keep it in a file: `mcp-gateway servers.json lessons.jsonl`.
- Rust: `Field::Request`, the reason that `explain` gives for a tool that was found by an earlier request.
- Benchmark: `cargo run --release -- data learn`, with all languages of International Tool Calling.

An index that learned nothing gives the results of 0.3.1, to the last digit, and is as fast. A size-optimized Rust program grows by 229 KB instead of 205 KB, and the npm package is 13 KB compressed instead of 11 KB.

## 0.3.1

- Python: the type hints now have `Index.suppliers` and `Supplier`. In 0.3.0 the method worked, but type checkers and editors called it an error.
- Fixed in all three packages: a server with odd tool definitions could keep `suppliers` busy. When a tool asked for thousands of ids and thousands of tools gave them, 280 KB of definitions took 4 seconds in Rust and Python and 15 seconds in JavaScript, and larger ones took minutes. Now the same calls take 0.1 and 0.4 seconds. In JavaScript, a long line of underscores in the description of a parameter had the same effect. Pi asks for suppliers in every search, so there the update matters most.

The results are those of 0.3.0 for all 5,139 tools of our tests.

## 0.3.0

- **Suppliers.** `index.suppliers(&hits, 3)` proposes the tools that give what the found tools need: `list_channels` for the `channel_id` of `send_message`. It reads names and schemas only, needs no model, and gives the same results in Rust, Python and JavaScript. How often it is right, and where it does not help, is in [BENCHMARK.md](docs/BENCHMARK.md#suppliers).
- LangChain, FastMCP and LiveKit Agents: the option `suppliers=3`. Pydantic AI: `search_with_suppliers` next to `search`. The examples for the Claude API and the MCP gateway use suppliers too.
- Pi: `tool_search` now also loads up to 3 suppliers, and names the parameter that each of them gives. It is always on, because a tool that needs an unknown id is of no use alone. Everything needed is found in 61.0% instead of 59.5% and in 20.2% instead of 18.1% of the requests, for 60 to 140 more tokens per search.
- Rust: `Tool::required`, `Tool::returns`, `Tool::result_schema` and `Hit::named`. `Tool::schema` and `add_json` now also read `required` and the `outputSchema` of a tool.
- Benchmark: `suppliers.py`, and labels for 18 public MCP servers.

The ranking of searches is unchanged: 10,599 requests give the same results, to the last digit. Reading what a tool gives and needs has a price in Rust and Python: 10 microseconds and 1.2 KB for each tool. A size-optimized Rust program grows by 218 KB instead of 146 KB, and the npm package is 10 KB compressed instead of 5 KB.

## 0.2.4

- Pi: an extension that takes the place of `tool_search`. Install it with `pi install npm:toolcue`.
- LiveKit Agents: `toolcue.livekit.ToolcueSearchStrategy` for `ToolSearchToolset(search_strategy=...)`. Install `toolcue[livekit]`.
- Benchmark: the searches of Pi and of LiveKit Agents, and how much a search adds to the context of Pi.
- Every release now also appears on GitHub with its part of this file.

The ranking is unchanged.

## 0.2.3

- Fixed in all three packages: a request with one very long word, such as a DNA sequence, could block the search for minutes. 128,000 letters took about 2 seconds in Rust and Python, and 32,000 took about 10 seconds in JavaScript. Now both take less than 0.02 seconds.
- Strands Agents: `searchStrategy` of `toolcue/strands` for `Offload.defer(..., { searchStrategy })`.
- Claude API: examples with the tool runner of the Anthropic SDK, in the READMEs of the npm and the Python package.
- Benchmark: the search of Strands Agents.

The ranking is unchanged.

## 0.2.2

- JavaScript: the npm package `toolcue`, the same ranking in TypeScript and without dependencies.
- AI SDK: `search` of `toolcue/ai` for `toolSearch({ search })`.
- README: the comparison with zeroclaw, rig and Codex also without filler words. zeroclaw and rig ask the model for keywords, and whole sentences alone made them look worse than they are.
- Benchmark: the searches of the AI SDK and of Mastra.

The Rust crate and the Python package are unchanged.

## 0.2.1

- LangChain: `toolcue.langchain.ToolcueToolRetriever` for `ToolSearchMiddleware(retriever=...)`. Install `toolcue[langchain]`.
- Pydantic AI and FastMCP: a tool whose schema has a value that JSON does not know, such as a default of infinity, no longer stops every search.
- Benchmark: LangChain's own search in the comparison.

## 0.2.0

- Pydantic AI: `toolcue.pydantic_ai.search` for `ToolSearch(strategy=...)`. Install `toolcue[pydantic-ai]`.
- FastMCP: `toolcue.fastmcp.ToolcueSearchTransform`. Install `toolcue[fastmcp]`.
- Arabic: words lose their articles and endings, and a verb in the request finds the noun in the description. This changes the ranking of text in Arabic script and of nothing else.
- Benchmark: Chinese and Arabic data, and a comparison with the search of both frameworks.

## 0.1.0

First release.

- `Index`: add, replace, remove, search, search with a filter, explain.
- Reads MCP, OpenAI, Anthropic and Gemini tool definitions (`json` feature).
- Python package.
- Examples: an MCP gateway that shows many servers as two tools, and a rig agent that picks its tools by keyword.
