# toolcue

Tool search for AI agents. Give it hundreds of tools and a short request, and it returns the few that fit. It needs no model, no network and no other package, and it [learns from use](#it-learns-from-use).

| You use | Install |
|---|---|
| [AI SDK](#ai-sdk), [TanStack AI](#tanstack-ai), [Strands Agents](#strands-agents), the [Claude API](#claude-api) or [none of them](#on-its-own) | `npm install toolcue` |
| [Pi](#pi), the coding agent | `pi install npm:toolcue` |
| MCP servers in an agent with a tool search, such as Codex | [`npx -y toolcue wrap --`](#your-agent-does-not-find-a-tool) before the command of a server |
| Your own MCP server, which agents should find | [`npx toolcue check`](#do-agents-find-your-tools) |
| An agent with MCP servers, and you want to know what it misses | [`npx toolcue doctor`](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/CHECK.md#your-own-agent) |
| An agent that has used your MCP servers for a while | [`npx toolcue learn`](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/WRAP.md#learn-from-your-past-sessions) |

## Your agent does not find a tool?

Agents with many MCP servers search for tools, mostly by words, and descriptions often lack these words. In the settings of your agent, put `toolcue wrap` before the command of a server:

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

It starts the server and passes everything on, but the descriptions get examples of what agents search for. It knows them for 1,212 tools of 88 popular servers, and takes [your own](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/WRAP.md#all-other-servers) for all others. In a test with 525 tools of 69 servers, 18 tool searches showed a needed tool 10 to 14 points more often. [WRAP.md](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/WRAP.md) has the details and the limits.

`npx toolcue learn` reads the past sessions of Claude Code, Codex and Pi on your computer. It finds [more words](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/WRAP.md#the-words), those that your agent used right before it called each tool, and what helps with [calls that keep failing](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/WRAP.md#calls-that-keep-failing). `wrap` adds both. It keeps general words only, and sends nothing to anybody.

## Do agents find your tools?

For the makers of MCP servers. The command tries searches for your tools in the tool searches of 18 open agents and frameworks, among 525 tools of other servers:

```sh
npx toolcue check -- node server.js            # or the URL of your server
```

For popular servers, it knows what agents search for. For others, it prints a prompt, with which a model writes it. Put the answer into a file, next to how your server starts:

```json
{
  "mcpServers": {
    "tickets": { "command": "node", "args": ["server.js"] }
  },
  "searches": {
    "create_ticket": ["report a bug", "open support request", "file an issue"]
  }
}
```

```sh
npx toolcue check toolcue.json --min 60        # exit code 1 if the tools are shown less often
```

Then it says how many of the 18 show each tool for each search, which tool comes first instead, which words are not in its definition, what examples in the descriptions would change, and whether the instructions of your server hide its tools. In a test with 76 tools, three examples of searches at the end of the description raised the tasks for which a tool was shown from 71% to 91%. [CHECK.md](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/CHECK.md) has the details, the limits, and the GitHub Action.

## AI SDK

With `toolSearch()`, the [AI SDK](https://ai-sdk.dev/docs/ai-sdk-core/tool-search) shows the model one search tool and loads the others when a search finds them. Its `search` option takes `toolcue`:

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

Only tools with `deferLoading: true` are searched. For the tools of an MCP client:

```ts
const tools = Object.fromEntries(
  Object.entries(await mcp.tools()).map(([name, tool]) => [name, { ...tool, deferLoading: true }]),
);
```

**Tell the model how to search.** With another description, the model writes a line for each tool that it needs, with other words for the same. In our tests, that [helps more](#tell-the-model-how-to-search) than anything else:

```ts
import { HOW_TO_SEARCH } from "toolcue";

const searchTool = {
  ...toolSearch({ search }),
  description: `Finds more tools and loads them for your next step. ${HOW_TO_SEARCH}`,
};
```

To make it [learn from use](#it-learns-from-use), make your own `search` and tell it after a run which search led to which tool:

```ts
import { lessons } from "toolcue";
import { createSearch } from "toolcue/ai";

const search = createSearch();
const { responseMessages } = await generateText({
  model: "openai/gpt-6-luna",
  tools: { search: toolSearch({ search }), ...tools },
  stopWhen: isStepCount(10),
  prompt: "Open a pull request for this branch and tell the team.",
});
for (const [request, name] of lessons(responseMessages, "search")) search.learn(request, name);
```

The `search` option needs version 7.0.127 of `ai`. It exists because of [a case from production](https://github.com/vercel/ai/issues/21861): the model asks for "gmail list messages", and `linear_list_teams` takes the last of five places from `gmail_get_message`, so the model has to search again. With `toolcue` and the six tools of that report, both Gmail tools are there.

## TanStack AI

A [middleware](https://tanstack.com/ai/latest/docs/advanced/middleware) that holds tools back until the model has searched for them:

```ts
import { chat } from "@tanstack/ai";
import { toolSearch } from "toolcue/tanstack";

const search = toolSearch(manyTools);
const stream = chat({ adapter, threadId, messages, tools: alwaysThere, middleware: [search] });
```

The model gets `alwaysThere` and one more tool, `search_tools`, and from its next step on what its searches found. Give the tools to `toolSearch` in place of marking them with `lazy: true`; those of an MCP client work too. The messages say what was found, so the next request of a chat has these tools again, also on another server. On the GPT and Claude models that can take a tool [in the middle of a chat](https://github.com/TanStack/ai/blob/main/docs/advanced/mid-conversation-changes.md), the prompt cache stays.

It tells the model [how to search](#tell-the-model-how-to-search), and `howToSearch` takes a text of your own. `toolSearch(manyTools, { suppliers: 3 })` adds [what the found tools need](#tools-that-other-tools-need), and `limit` is how many tools a search loads, 5 by default.

To make it [learn from use](#it-learns-from-use), keep `search` for all requests, and tell it which search led to which tool:

```ts
import { lessons } from "toolcue";

for (const [request, name] of lessons(messages, "search_tools")) search.learn(request, name);
```

It needs version 1.0 of `@tanstack/ai`.

## Strands Agents

With `Offload.defer`, [Strands Agents](https://strandsagents.com) keeps the parameters of the tools from the model until it has searched for them. Its `searchStrategy` option takes `toolcue`:

```ts
import { Agent } from "@strands-agents/sdk";
import { Offload } from "@strands-agents/sdk/context-manager";
import { searchStrategy } from "toolcue/strands";

const defer = Offload.defer("toolSpecs", { search: "client", searchStrategy });
const agent = new Agent({ tools, contextManager: { strategies: [defer.when({ toolCount: 20 })] } });
```

This starts at 20 tools and works with every model. It ranks by name, description, parameters and the name of the MCP server.

With `const searchStrategy = createSearchStrategy()`, also from `toolcue/strands`, it can [learn from use](#it-learns-from-use):

```ts
const before = agent.messages.length;
await agent.invoke("Open a pull request for this branch and tell the team.");
for (const [request, name] of lessons(agent.messages.slice(before), "search_tools")) {
  searchStrategy.learn(request, name);
}
```

With GPT-5.4 or newer, try `search: "auto"` first: OpenAI then searches itself, and on English sentences it [finds more](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/BENCHMARK.md#against-models). `Offload.defer` needs version 1.30 of `@strands-agents/sdk`, which still marks it as experimental.

## Pi

```sh
pi install npm:toolcue
```

`toolcue` then takes the place of the `tool_search` of [Pi](https://pi.dev). It needs no setting of its own, no model and no key, and it finds tools described in Chinese or Arabic too. It also tells the model [how to search](#tell-the-model-how-to-search).

Pi turns `tool_search` on for the MCP servers that have `"exposure": "deferred"` in `~/.pi/agent/mcp.json`:

```json
{ "mcpServers": { "github": { "url": "https://api.githubcopilot.com/mcp/", "exposure": "deferred" } } }
```

To have it for all servers, also with [`pi-mcp-adapter`](https://www.npmjs.com/package/pi-mcp-adapter), add this to `~/.pi/agent/settings.json`. The second line ends the warning that Pi's own search was not loaded:

```json
{
  "defaultTools": ["+tool_search"],
  "extensions": ["-builtin:tool-search"]
}
```

**Why another search?** What a search loads stays in the context until the end of the session. By default, Pi loads 8 tools and prefers those that contain most of the words, which are often the ones with the longest definitions. `toolcue` loads 5, and up to 3 more that give what these need: `send_message` brings `list_channels`, "gives channel_id". Measured with requests for the tools of real MCP servers, and with [the searches](#tell-the-model-how-to-search) of Claude Opus 5.6 for them:

| | Every needed tool found, 1,000 tools | Tokens per search | Every needed tool found, 525 tools | Tokens per search |
|---|---:|---:|---:|---:|
| Pi's own search | 83.5% | 1,247 | 44.7% | 2,385 |
| `toolcue` | 82.5% | **715** | **51.1%** | **1,049** |

The second set has only 94 requests, most of them for several tools.

The search inside code mode scripts, `api({ query })`, stays Pi's own. To search by meaning instead of words, look for an extension with an embedding model.

`toolcue` needs Pi 1.2. It runs inside Pi, reads only the names, descriptions and parameters of the tools, and sends nothing over the network. To go back, run `pi remove npm:toolcue` and delete the `extensions` line.

## Claude API

Claude loads a tool with `defer_loading` when a search answers with a [reference](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool) to it. With the tool runner of the Anthropic SDK, and `tools` made with `betaZodTool`:

```ts
import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { HOW_TO_SEARCH, Index } from "toolcue";
import { z } from "zod";

const index = new Index();
index.add(tools);

const searchTools = betaZodTool({
  name: "search_tools",
  description: "Finds tools and loads them.",
  inputSchema: z.object({ query: z.string().describe(HOW_TO_SEARCH) }),
  run: ({ query }) => {
    const hits = index.searchAll(query);
    if (hits.length === 0) return "No tool found. Try other words.";
    const found = [...hits, ...index.suppliers(hits)];
    return found.map(({ name }) => ({ type: "tool_reference", tool_name: name }));
  },
});

const message = await new Anthropic().beta.messages.toolRunner({
  model: "claude-opus-5-6",
  max_tokens: 16_000,
  tools: [searchTools, ...tools.map((tool) => ({ ...tool, defer_loading: true }))],
  messages: [{ role: "user", content: "Open a pull request for this branch." }],
});
```

[`HOW_TO_SEARCH`](#tell-the-model-how-to-search) tells Claude how to search, and `suppliers` adds [what the found tools need](#tools-that-other-tools-need). To make the index [learn from use](#it-learns-from-use), keep the runner and read its messages at the end:

```ts
const runner = new Anthropic().beta.messages.toolRunner({ ... });
const message = await runner;
for (const [request, name] of lessons(runner.params.messages, "search_tools")) {
  index.learn(request, name);
}
```

The list of tools stays the same, so the prompt cache is kept. Claude also has a keyword search of its own, which needs none of this code. The benchmark [compares them](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/BENCHMARK.md#against-models).

## How often does it find the tools?

Requests for which every needed tool is in the first 5 results, in %:

| Own search → `toolcue` | AI SDK | TanStack AI 1.16.0 | Strands Agents | Pi |
|---|---:|---:|---:|---:|
| [A model's searches](#tell-the-model-how-to-search), 1,000 tools | 65.7 → **78.2** | 67.5 → **78.8** | **79.0** → 78.8 | 76.5 → **78.8** |
| A model's searches, tasks for several tools | 28.7 → **40.8** | 25.5 → **41.8** | 37.2 → **41.5** | 34.8 → **41.8** |
| A user's sentences in English, mean of six datasets | 14.3 → **37.3** | 15.3 → **38.4** | 35.5 → **38.4** | 19.8 → **37.9** |
| Chinese, ACEBench | 1.0 → **90.6** | 1.0 → **96.8** | 1.8 → **96.8** | 91.8 → **96.2** |
| Chinese, ITC | 0.9 → **71.1** | 0.9 → **74.4** | 0.9 → **74.4** | 71.6 → **73.9** |
| Arabic \* | 51.0 → **65.3** | 51.0 → **83.7** | 49.0 → **83.7** | 51.0 → **83.7** |

\* 49 new requests, but the Arabic rules of `toolcue` were written with other requests for the same 36 tools, which flatters it.

When a model writes the search, that of Strands Agents is as good where one tool is enough. The AI SDK does not pass the parameters of the tools on, which is why `toolcue` finds less there. The first two rows are means over the searches of three models. TanStack AI 1.17.0 ranks with BM25 ([our change](https://github.com/TanStack/ai/pull/2671)), and finds 79.3 and 31.6% in them. [What one lookup finds](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/TOOL-SEARCHES.md) compares 19 projects.

[How this was measured](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/BENCHMARK.md#typescript-frameworks), and where another search is the better choice.

## On its own

```ts
import { Index } from "toolcue";

const index = new Index();
index.add(
  [
    { name: "create_event", description: "Add an event to the calendar." },
    { name: "sendEmail", description: "Send a message." },
  ],
  "office",
);

for (const hit of index.search("email the team")) {
  console.log(hit.server, hit.name, hit.score);
}
```

`add` takes one tool, a list, or the result of an MCP `tools/list`, in the MCP, OpenAI, Anthropic or Gemini format. With the MCP SDK:

```ts
index.add(await client.listTools(), "github");
```

| Call | What it does |
|---|---|
| `add(tools, server = "")` | Adds tools, or replaces those with the same server and name |
| `search(request, limit = 5, allowed?)` | The best tools first. `allowed(hit)` can leave tools out before the limit applies |
| `searchAll(searches, limit = 5, allowed?)` | The same for several searches at once: a list, or a text with one in each line ([below](#tell-the-model-how-to-search)) |
| `learn(request, name, server = "")` | Tells the index which tool answered a request ([below](#it-learns-from-use)) |
| `suppliers(tools, limit = 3, allowed?)` | The tools that give what these tools need ([below](#tools-that-other-tools-need)) |
| `explain(request, name, server = "")` | Which words matched, in which part of the tool, and what each added |
| `remove(name, server = "")`, `removeServer(server)` | Take tools out again |

Results never depend on the order in which tools were added.

The package is an ES module for Node 20 or newer, Bun, Deno, browsers and edge runtimes. It gives the same ranking as the Rust crate and the Python package of the same name, and a shared test checks that. How it ranks, and when an embedding model is the better choice, is described in the [main repository](https://github.com/AbderrhmanAbdellatif/toolcue).

### Tell the model how to search

`toolcue` knows words, and a model knows what they mean: that "book a table" is a calendar event, or what a question in Arabic is about. `HOW_TO_SEARCH` is a text for the parameter of your search tool. The model then writes a line for each tool that the task needs, with other words for the same, and `searchAll` takes the lines as they are:

```ts
import { HOW_TO_SEARCH } from "toolcue";

const searchTool = {
  name: "search_tools",
  description: "Finds tools and loads them.",
  input_schema: {
    type: "object",
    properties: { query: { type: "string", description: HOW_TO_SEARCH } },
    required: ["query"],
  },
};

// What a model can write when a user asks: "هل ستمطر غدا؟ أخبر الفريق"
index.searchAll("weather forecast, rain, temperature\nsend message, write to team, notify");
```

With the searches that three Claude models wrote this way, the requests that get every needed tool among the first 5 of 1,000 MCP tools go from 60% to 79%, the mean of 72% to 83%. For requests in another script than the tools, such as Hindi or Arabic for tools described in English, it is 66%, the mean of 55% to 71%, instead of 9% ([more](https://github.com/AbderrhmanAbdellatif/toolcue#tell-the-model-how-to-search)). The text asks for English words, and for some in the language of the user, so that tools in either of them are found. Small open models write poor searches: with one of them, use `searchAll([request, query])`, so that the request itself counts too.

### It learns from use

"Book a table for two" shares no word with `create_event`, "Add an event to the calendar", so no word search finds it. Once the index knows which tool answered such a request, it does, in any language and without a model:

```ts
index.learn("book a table for Friday", "create_event", "office");
index.search("book a table for two"); // create_event
```

`lessons` reads a finished chat and says what there is to learn. It pairs each call that worked with the search that had shown the tool, and with the tries right before it that led nowhere:

```ts
import { lessons } from "toolcue";

for (const [request, name] of lessons(messages, "search_tools")) index.learn(request, name);
```

It knows the messages of the Anthropic, OpenAI, Gemini and Bedrock Converse APIs, of the AI SDK, of Strands Agents and of TanStack AI. Without the name of a search tool, it pairs the messages of the user with the tools that were called next. When a chat goes on, give it only the new messages, because what it reads again counts again.

On nine datasets, learning from one half of the requests raises those of the other half that get every needed tool from 48% to 64%, or to 53% when it hears only of the tools that it found itself ([where it helps and where not](https://github.com/AbderrhmanAbdellatif/toolcue#it-learns-from-use)). Everyone who searches the index gets the results, so use one for each user, or for a team that trusts each other.

What an index learned lives in memory. To keep it, save the pairs, and learn them again at the next start. In Node, with a line of JSON for each, as the Python package and its [MCP gateway](https://github.com/AbderrhmanAbdellatif/toolcue#mcp-gateway) do it:

```ts
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const file = "lessons.jsonl";
const saved = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
for (const { request, name } of saved.map((line) => JSON.parse(line))) search.learn(request, name);

for (const [request, name] of lessons(messages, "search_tools")) {
  search.learn(request, name);
  appendFileSync(file, `${JSON.stringify({ request, name })}\n`);
}
```

### Tools that other tools need

`send_message` needs a `channel_id`. `list_channels` gives it, but shares no word with "message the team that I am late", so no search finds it. `suppliers` does, from the names and schemas alone:

```ts
const hits = index.search("message the team that I am late");
for (const { name, param, neededBy } of index.suppliers(hits)) {
  console.log(`${name} gives the ${param} of ${neededBy}`);
}
```

It proposes tools that list, search or read, on the same server, and goes back two steps. It takes the hits of a search or any objects with a `name` and a `server`. [How often it is right, and where it does not help](https://github.com/AbderrhmanAbdellatif/toolcue#tools-that-other-tools-need).

The AI SDK and Strands Agents cut the list of a search themselves, so their integrations do not add suppliers.

Licensed under either of Apache-2.0 or MIT, at your option.
