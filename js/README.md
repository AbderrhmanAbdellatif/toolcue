# toolcue

Tool search for AI agents. Give it hundreds of tools and a short request, and it returns the few that fit. It needs no model, no network and no other package.

```sh
npm install toolcue
```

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

The `search` option needs version 7.0.127 of `ai`. It exists because of [a case from production](https://github.com/vercel/ai/issues/21861): the model asks for "gmail list messages", and `linear_list_teams` takes the last of five places from `gmail_get_message`, so the model has to search again. With `toolcue`, both Gmail tools are there.

Requests for which every needed tool is in the first 5 results, in %:

| | AI SDK, `toolSearch()` | AI SDK with `toolcue` |
|---|---:|---:|
| English sentences, mean of six datasets | 14.3 | **37.3** |
| The same without filler words | 27.7 | **37.2** |
| Chinese, ACEBench | 1.0 | **90.8** |
| Chinese, ITC | 0.9 | **71.1** |
| Arabic \* | 51.0 | **65.3** |

\* 49 new requests, but the Arabic rules of `toolcue` were written with other requests for the same 36 tools, which flatters it.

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
| `explain(request, name, server = "")` | Which words matched, in which part of the tool, and what each added |
| `remove(name, server = "")`, `removeServer(server)` | Take tools out again |

Results never depend on the order in which tools were added.

The package is an ES module for Node 20 or newer, Bun, Deno, browsers and edge runtimes. It gives the same ranking as the Rust crate and the Python package of the same name, and a shared test checks that. How it ranks, and when an embedding model is the better choice, is described in the [main repository](https://github.com/AbderrhmanAbdellatif/toolcue).

Licensed under either of Apache-2.0 or MIT, at your option.
