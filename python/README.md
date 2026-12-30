# toolcue

Tool search for AI agents. Give it hundreds of tools and a short request, and it returns the few that fit. It needs no model and no network, and it [learns from use](#it-learns-from-use).

| You use | Install |
|---|---|
| [An MCP client](#mcp-gateway) without a tool search, such as LM Studio | nothing, `uvx` starts it |
| [Strands Agents](#strands-agents) | `pip install "toolcue[strands]"` |
| [OpenAI Agents SDK](#openai-agents-sdk) | `pip install "toolcue[openai-agents]"` |
| [Google ADK](#google-adk) | `pip install "toolcue[google-adk]"` |
| [LangChain](#langchain) | `pip install "toolcue[langchain]"` |
| [Pydantic AI](#pydantic-ai) | `pip install "toolcue[pydantic-ai]"` |
| [FastMCP](#fastmcp) | `pip install "toolcue[fastmcp]"` |
| [LiveKit Agents](#livekit-agents) | `pip install "toolcue[livekit]"` |
| [The Claude API](#claude-api) or [none of them](#on-its-own) | `pip install toolcue` |

## MCP gateway

<!-- mcp-name: io.github.AbderrhmanAbdellatif/toolcue -->

One MCP server in front of all your others. The model gets two tools, `search_tools` and `call_tool`, instead of hundreds:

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

`servers.json` holds your other servers, in the same format. The gateway connects to local and remote ones, knows what agents search for in [popular ones](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/WRAP.md#popular-servers), and learns from the calls. `lessons.jsonl` keeps what it learned for the next start. To see in a terminal what a search finds:

```sh
uvx --python 3.13 "toolcue[mcp]" /home/me/servers.json --search "read a file"
```

For each server you say which tools are on: `"enabledTools": ["get_*"]`, `"disabledTools": ["delete_file"]` or `"readOnly": true`. The tools of a server with `"guest": true` push no others out of a search. `--lock` holds back tools that a server has added or changed until you accept them, `--audit` logs which tools were called, `--review` finds in this log which ones nobody needed, and `--reading-tool` lets your client allow reading for good while it asks about everything else.

[What it does, and what to know before](https://github.com/AbderrhmanAbdellatif/toolcue#mcp-gateway), and a [checklist for production](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/DEPLOYMENT.md). It needs Python 3.11.

## Strands Agents

The SDK has no tool search in Python. This plugin brings one:

```python
from strands import Agent
from toolcue.strands import ToolSearch

agent = Agent(tools=[...], plugins=[ToolSearch(many_tools)])
```

The model gets the `tools` of the agent and one more, `search_tools`. What a search finds comes from the next step on, and stays while the chat has the search or a call of the tool in its messages. `many_tools` can hold everything that an agent takes, also an `MCPClient`.

It tells the model [how to search](#tell-the-model-how-to-search), and `how_to_search` takes a text of your own. `ToolSearch(many_tools, suppliers=3)` adds [what the found tools need](#tools-that-other-tools-need), and `limit` is how many tools a search loads, 5 by default. It needs version 1.62 of `strands-agents`.

To make it [learn from use](#it-learns-from-use), keep the plugin, and tell it after a run which search led to which tool:

```python
from toolcue import lessons

search = ToolSearch(many_tools)
agent = Agent(tools=[...], plugins=[search])

before = len(agent.messages)
agent("Open a pull request for this branch.")
for request, name in lessons(agent.messages[before:], search="search_tools"):
    search.learn(request, name)
```

## OpenAI Agents SDK

```python
from agents import Agent
from toolcue.openai_agents import ToolSearch

agent = Agent(name="Assistant", tools=[*ToolSearch(tools)])
```

The model gets one tool, `search_tools`, and from its next step on what its searches found. This works with every model that the SDK can run. With GPT-5.4 or newer, try the `ToolSearchTool` of the SDK first: OpenAI then searches itself, and on English sentences it [finds more](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/BENCHMARK.md#against-models).

To hold back the tools of an MCP server too, give it the filter of the search:

```python
search = ToolSearch(tools)
github = MCPServerStreamableHttp(params, tool_filter=search.filter)
agent = Agent(name="Assistant", tools=[*search], mcp_servers=[github])
```

What was found holds for one run. The next run has it again when it gets the messages, by a session or by `result.to_input_list()`. When OpenAI keeps the chat (`conversation_id`, `previous_response_id`), the model has to search again.

`limit`, `suppliers` and `how_to_search` are as in [Strands Agents](#strands-agents). To make it [learn from use](#it-learns-from-use), keep the search, and give it what `lessons(result.to_input_list(), search="search_tools")` finds. It needs version 0.24 of `openai-agents`.

## Google ADK

ADK has no tool search in Python. This toolset brings one:

```python
from google.adk.agents import Agent
from toolcue.google_adk import ToolSearchToolset

agent = Agent(name="assistant", model="gemini-3.5-flash", tools=[ToolSearchToolset(tools)])
```

`tools` can hold functions, tools and toolsets, such as `McpToolset`. The model gets one tool, `search_tools`, and from its next step on what its searches found, for the rest of the session. The names stand in the state of the session, so this also works when the next request reaches another server. A toolset that signs the user in by ADK has to stand in the `tools` of the agent itself.

`limit`, `suppliers` and `how_to_search` are as in [Strands Agents](#strands-agents). To make it [learn from use](#it-learns-from-use), keep the toolset, and give it what `lessons(events, search="search_tools")` finds in the events of a run. It needs version 1.28 of `google-adk`.

## Pydantic AI

```sh
pip install "toolcue[pydantic-ai]"
```

```python
from pydantic_ai import Agent
from pydantic_ai.capabilities import ToolSearch
from toolcue.pydantic_ai import search

agent = Agent("mistral:mistral-large-latest", toolsets=[...], capabilities=[ToolSearch(strategy=search, tools="all")])
```

The model gets one search tool, and the definitions of the tools that it finds. `tools="all"` needs Pydantic AI 2.70; before that, mark the tools with `defer_loading=True`. A second search brings tools that the first one did not.

To [tell the model how to search](#tell-the-model-how-to-search), which in our tests helps more than anything else:

```python
from toolcue import HOW_TO_SEARCH

ToolSearch(strategy=search, tools="all", parameter_description=HOW_TO_SEARCH)
```

`search_with_suppliers`, in place of `search`, also brings [what the found tools need](#tools-that-other-tools-need), right after the best five.

To make it [learn from use](#it-learns-from-use), make your own search and tell it after a run which search led to which tool:

```python
from toolcue import lessons
from toolcue.pydantic_ai import ToolcueSearch

search = ToolcueSearch()  # ToolcueSearch(suppliers=3) for what the found tools need
agent = Agent("mistral:mistral-large-latest", toolsets=[...], capabilities=[ToolSearch(strategy=search, tools="all")])

result = agent.run_sync("Open a pull request for this branch.")
for request, name in lessons(result.new_messages(), search="search_tools"):
    search.learn(request, name)
```

## FastMCP

```sh
pip install "toolcue[fastmcp]"
```

```python
from fastmcp import FastMCP
from toolcue.fastmcp import ToolcueSearchTransform

mcp = FastMCP("Server", transforms=[ToolcueSearchTransform()])
```

It takes the arguments of FastMCP's `BM25SearchTransform` and shows clients the same two tools, `search_tools` and `call_tool`. The first one tells the model [how to search](#tell-the-model-how-to-search), and `how_to_search` takes a text of your own. With `ToolcueSearchTransform(suppliers=3)`, a search also shows [what the found tools need](#tools-that-other-tools-need).

An MCP server does not see which search a call belongs to, so it cannot [learn](#it-learns-from-use) by itself. If yours knows, `learn(request, name)` of the transform tells the search.

## LangChain

```sh
pip install "toolcue[langchain]"
```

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

It takes the place of `BM25ToolRetriever` and also loads 5 tools per search, unless you pass another `k`. The description [tells the model how to search](#tell-the-model-how-to-search). `ToolcueToolRetriever(suppliers=3)` adds [what the found tools need](#tools-that-other-tools-need). It needs LangChain 1.6, which still marks this middleware as beta.

Keep the retriever to make it [learn from use](#it-learns-from-use):

```python
from toolcue import lessons

retriever = ToolcueToolRetriever()
...
result = agent.invoke({"messages": [("user", "Open a pull request for this branch.")]})
for request, name in lessons(result["messages"], search="tool_search"):
    retriever.learn(request, name)
```

## LiveKit Agents

```sh
pip install "toolcue[livekit]"
```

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

It takes the place of `BM25SearchStrategy`, also in `ToolProxyToolset`. `query_description` [tells the model how to search](#tell-the-model-how-to-search). In LiveKit a new search unloads the tools of the last one. `ToolcueSearchStrategy(suppliers=3)` adds [what the found tools need](#tools-that-other-tools-need), so that both are there together. It needs version 1.5.3 of `livekit-agents`, which still marks these toolsets as beta.

## Claude API

Claude loads a tool with `defer_loading` when a search answers with a [reference](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool) to it. With the tool runner of the Anthropic SDK, and `tools` made with `@beta_tool(defer_loading=True)`:

```python
from anthropic import Anthropic, beta_tool
from toolcue import HOW_TO_SEARCH, Index

index = Index()
index.add([tool.to_dict() for tool in tools])

@beta_tool(description=f"Finds tools and loads them. {HOW_TO_SEARCH}")
def search_tools(query: str):
    hits = index.search_all(query)
    found = [*hits, *index.suppliers(hits)]
    references = [{"type": "tool_reference", "tool_name": tool.name} for tool in found]
    return references or "No tool found. Try other words."

message = Anthropic().beta.messages.tool_runner(
    model="claude-opus-5-6",
    max_tokens=16_000,
    tools=[search_tools, *tools],
    messages=[{"role": "user", "content": "Open a pull request for this branch."}],
).until_done()
```

[`HOW_TO_SEARCH`](#tell-the-model-how-to-search) tells Claude how to search, and `suppliers` adds [what the found tools need](#tools-that-other-tools-need). To make the index [learn from use](#it-learns-from-use), keep the runner and collect the chat instead of `until_done()`:

```python
chat = []
for message in runner:
    chat += [message, runner.generate_tool_call_response()]
for request, name in lessons(chat, search="search_tools"):
    index.learn(request, name)
```

The list of tools stays the same, so the prompt cache is kept. Claude also has a keyword search of its own, which needs none of this code. The benchmark [compares them](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/BENCHMARK.md#against-models).

## How often does it find the tools?

Requests for which every needed tool is in the first 5 results, in %:

| Own search → `toolcue` | Pydantic AI, `keywords` | FastMCP | LangChain | LiveKit Agents |
|---|---:|---:|---:|---:|
| [A model's searches](#tell-the-model-how-to-search), 1,000 tools | 64.8 → **78.8** | 78.0 → **78.8** | 77.7 → **78.8** | 78.2 → **79.0** |
| A model's searches, tasks for several tools | 23.8 → **41.8** | 31.9 → **41.8** | 32.6 → **41.8** | 31.2 → **41.1** |
| A user's sentences in English, mean of six datasets | 11.5 → **38.4** | 29.9 → **38.4** | 28.1 → **38.4** | 27.9 → **38.4** |
| Chinese, ACEBench | 2.8 → **96.8** | 1.8 → **96.8** | 4.2 → **96.8** | 2.0 → **92.4** |
| Chinese, ITC | 9.0 → **74.4** | 1.4 → **74.4** | 12.3 → **74.4** | 1.4 → **74.4** |
| Arabic \* | 51.0 → **83.7** | 53.1 → **83.7** | 0.0 → **83.7** | 51.0 → **83.7** |

\* 49 new requests, but the Arabic rules of `toolcue` were written with other requests for the same 36 tools, which flatters it.

The first two rows are means over the searches of three models. [What one lookup finds](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/TOOL-SEARCHES.md) compares 19 projects.

[How this was measured](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/docs/BENCHMARK.md#python-frameworks), and where another search is the better choice.

## On its own

```sh
pip install toolcue
```

```python
from toolcue import Index

index = Index()
index.add(
    [
        {"name": "create_event", "description": "Add an event to the calendar."},
        {"name": "sendEmail", "description": "Send a message."},
    ],
    server="office",
)

for hit in index.search("email the team", limit=5):
    print(hit.server, hit.name, hit.score)
```

`add` takes one tool, a list, or the result of an MCP `tools/list`. The tools can be dictionaries in the MCP, OpenAI, Anthropic or Gemini format, or the objects of the MCP Python SDK:

```python
index.add(await session.list_tools(), server="github")
```

| Call | What it does |
|---|---|
| `add(tools, server="")` | Adds tools, or replaces those with the same server and name |
| `search(request, limit=5, allowed=None)` | The best tools first. `allowed(hit)` can leave tools out before the limit applies |
| `search_all(searches, limit=5, allowed=None)` | The same for several searches at once: a list, or a text with one in each line ([below](#tell-the-model-how-to-search)) |
| `learn(request, name, server="")` | Tells the index which tool answered a request ([below](#it-learns-from-use)) |
| `suppliers(tools, limit=3, allowed=None)` | The tools that give what these tools need ([below](#tools-that-other-tools-need)) |
| `explain(request, name, server="")` | Which words matched, in which part of the tool, and what each added |
| `remove(name, server="")`, `remove_server(server)` | Take tools out again |

Results never depend on the order in which tools were added.

The package is a thin layer over the Rust crate of the same name. How it ranks tools and when an embedding model is the better choice are described in the [main repository](https://github.com/AbderrhmanAbdellatif/toolcue).

### Tell the model how to search

`toolcue` knows words, and a model knows what they mean: that "book a table" is a calendar event, or what a question in Arabic is about. `HOW_TO_SEARCH` is a text for the parameter of your search tool. The model then writes a line for each tool that the task needs, with other words for the same, and `search_all` takes the lines as they are:

```python
from toolcue import HOW_TO_SEARCH

search_tool = {
    "name": "search_tools",
    "description": "Finds tools and loads them.",
    "input_schema": {
        "type": "object",
        "properties": {"query": {"type": "string", "description": HOW_TO_SEARCH}},
        "required": ["query"],
    },
}

# What a model can write when a user asks: "هل ستمطر غدا؟ أخبر الفريق"
index.search_all("weather forecast, rain, temperature\nsend message, write to team, notify")
```

With the searches that three Claude models wrote this way, the requests that get every needed tool among the first 5 of 1,000 MCP tools go from 60% to 79%, the mean of 72% to 83%. For requests in another script than the tools, such as Hindi or Arabic for tools described in English, it is 66%, the mean of 55% to 71%, instead of 9% ([more](https://github.com/AbderrhmanAbdellatif/toolcue#tell-the-model-how-to-search)). The text asks for English words, and for some in the language of the user, so that tools in either of them are found. Small open models write poor searches: with one of them, use `search_all([request, query])`, so that the request itself counts too.

### It learns from use

"Book a table for two" shares no word with `create_event`, "Add an event to the calendar", so no word search finds it. Once the index knows which tool answered such a request, it does, in any language and without a model:

```python
index.learn("book a table for Friday", "create_event", server="office")
index.search("book a table for two")  # create_event
```

`lessons` reads a finished chat and says what there is to learn. It pairs each call that worked with the search that had shown the tool, and with the tries right before it that led nowhere:

```python
from toolcue import lessons

for request, name in lessons(messages, search="search_tools"):
    index.learn(request, name)
```

It knows the messages of the Anthropic, OpenAI, Gemini and Bedrock Converse APIs, of LangChain and of Pydantic AI, and the events of Google ADK, as dictionaries or objects. Without `search`, it pairs the messages of the user with the tools that were called next. When a chat goes on, give it only the new messages, because what it reads again counts again.

On nine datasets, learning from one half of the requests raises those of the other half that get every needed tool from 48% to 64%, or to 53% when it hears only of the tools that it found itself ([where it helps and where not](https://github.com/AbderrhmanAbdellatif/toolcue#it-learns-from-use)). Everyone who searches the index gets the results, so use one for each user, or for a team that trusts each other.

What an index learned lives in memory. The searches of the frameworks can keep it in a file:

```python
search.keep("lessons.jsonl")  # learns what the file holds, and adds what it learns from now on
```

The file has a line of JSON for each lesson, with the request and the name of the tool, so people can read it, correct it and share it. With an `Index` of your own, save the pairs and learn them again.

### Tools that other tools need

`send_message` needs a `channel_id`. `list_channels` gives it, but shares no word with "message the team that I am late", so no search finds it. `suppliers` does, from the names and schemas alone:

```python
hits = index.search("message the team that I am late")
for tool in index.suppliers(hits):
    print(f"{tool.name} gives the {tool.param} of {tool.needed_by}")
```

It proposes tools that list, search or read, on the same server, and goes back two steps. It takes the hits of a search or the names of tools. [How often it is right, and where it does not help](https://github.com/AbderrhmanAbdellatif/toolcue#tools-that-other-tools-need).

Licensed under either of Apache-2.0 or MIT, at your option.
