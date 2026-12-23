# toolcue

Tool search for AI agents. Give it hundreds of tools and a short request, and it returns the few that fit. It takes microseconds and needs no model and no network.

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
| `explain(request, name, server="")` | Which words matched, in which part of the tool, and what each added |
| `remove(name, server="")`, `remove_server(server)` | Take tools out again |

Results never depend on the order in which tools were added.

The package is a thin layer over the Rust crate of the same name. How it ranks tools, how well it does and when an embedding model is the better choice are described in the [main repository](https://github.com/AbderrhmanAbdellatif/toolcue).

Licensed under either of Apache-2.0 or MIT, at your option.
