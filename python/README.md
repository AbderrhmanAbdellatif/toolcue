# toolcue

Tool search for AI agents. Give it hundreds of tools and a short request, and it returns the few that fit. It needs no model and no network, and it [learns from use](#it-learns-from-use).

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

It takes the arguments of FastMCP's `BM25SearchTransform` and shows clients the same two tools, `search_tools` and `call_tool`. With `ToolcueSearchTransform(suppliers=3)`, a search also shows [what the found tools need](#tools-that-other-tools-need).

An MCP server does not see which search a call belongs to, so it cannot [learn](#it-learns-from-use) by itself. If yours knows, `learn(request, name)` of the transform tells the search.

## LangChain

```sh
pip install "toolcue[langchain]"
```

```python
from langchain.agents import create_agent
from langchain.agents.middleware import ToolSearchMiddleware
from toolcue.langchain import ToolcueToolRetriever

search = ToolSearchMiddleware(retriever=ToolcueToolRetriever(), searchable_tools=tools)
agent = create_agent("openai:gpt-5.5", tools, middleware=[search])
```

It takes the place of `BM25ToolRetriever` and also loads 5 tools per search, unless you pass another `k`. `ToolcueToolRetriever(suppliers=3)` adds [what the found tools need](#tools-that-other-tools-need). It needs LangChain 1.6, which still marks this middleware as beta.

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
from toolcue.livekit import ToolcueSearchStrategy

search = ToolSearchToolset(id="search", tools=[...], search_strategy=ToolcueSearchStrategy())
agent = Agent(instructions="You are a voice assistant.", tools=[search])
```

It takes the place of `BM25SearchStrategy`, also in `ToolProxyToolset`. In LiveKit a new search unloads the tools of the last one. `ToolcueSearchStrategy(suppliers=3)` adds [what the found tools need](#tools-that-other-tools-need), so that both are there together. It needs version 1.5.3 of `livekit-agents`, which still marks these toolsets as beta.

## Claude API

Claude loads a tool with `defer_loading` when a search answers with a [reference](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool) to it. With the tool runner of the Anthropic SDK, and `tools` made with `@beta_tool(defer_loading=True)`:

```python
from anthropic import Anthropic, beta_tool
from toolcue import Index

index = Index()
index.add([tool.to_dict() for tool in tools])

@beta_tool
def search_tools(task: str):
    """Finds tools for a task and loads them.

    Args:
        task: The task in a few words.
    """
    hits = index.search(task)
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

`suppliers` adds [what the found tools need](#tools-that-other-tools-need). To make the index [learn from use](#it-learns-from-use), keep the runner and collect the chat instead of `until_done()`:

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
| English sentences, mean of six datasets | 11.5 → **38.2** | 29.9 → **38.2** | 28.1 → **38.2** | 27.9 → **38.4** |
| The same without filler words | 23.3 → **37.9** | 33.6 → **37.9** | 33.5 → **37.9** | 33.1 → **37.9** |
| Chinese, ACEBench | 2.8 → **96.8** | 1.8 → **96.8** | 4.2 → **96.8** | 2.0 → **92.6** |
| Chinese, ITC | 9.0 → **74.4** | 1.4 → **74.4** | 12.3 → **74.4** | 1.4 → **74.4** |
| Arabic \* | 51.0 → **83.7** | 53.1 → **83.7** | 0.0 → **83.7** | 51.0 → **83.7** |

\* 49 new requests, but the Arabic rules of `toolcue` were written with other requests for the same 36 tools, which flatters it.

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
| `learn(request, name, server="")` | Tells the index which tool answered a request ([below](#it-learns-from-use)) |
| `suppliers(tools, limit=3, allowed=None)` | The tools that give what these tools need ([below](#tools-that-other-tools-need)) |
| `explain(request, name, server="")` | Which words matched, in which part of the tool, and what each added |
| `remove(name, server="")`, `remove_server(server)` | Take tools out again |

Results never depend on the order in which tools were added.

The package is a thin layer over the Rust crate of the same name. How it ranks tools and when an embedding model is the better choice are described in the [main repository](https://github.com/AbderrhmanAbdellatif/toolcue).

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

It knows the messages of the Anthropic, OpenAI and Bedrock Converse APIs, of LangChain and of Pydantic AI, as dictionaries or objects. Without `search`, it pairs the messages of the user with the tools that were called next. When a chat goes on, give it only the new messages, because what it reads again counts again.

On nine datasets, learning from one half of the requests raises those of the other half that get every needed tool from 48% to 64%, or to 53% when it hears only of the tools that it found itself ([where it helps and where not](https://github.com/AbderrhmanAbdellatif/toolcue#it-learns-from-use)). What an index learned lives in memory: save the pairs to keep it. Everyone who searches the index gets the results, so use one for each user, or for a team that trusts each other.

### Tools that other tools need

`send_message` needs a `channel_id`. `list_channels` gives it, but shares no word with "message the team that I am late", so no search finds it. `suppliers` does, from the names and schemas alone:

```python
hits = index.search("message the team that I am late")
for tool in index.suppliers(hits):
    print(f"{tool.name} gives the {tool.param} of {tool.needed_by}")
```

It proposes tools that list, search or read, on the same server, and goes back two steps. It takes the hits of a search or the names of tools. [How often it is right, and where it does not help](https://github.com/AbderrhmanAbdellatif/toolcue#tools-that-other-tools-need).

Licensed under either of Apache-2.0 or MIT, at your option.
