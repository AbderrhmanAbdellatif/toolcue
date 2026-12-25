"""Compare toolcue with the search of Pydantic AI, FastMCP, LangChain, LiveKit Agents and Haystack.

    pip install "./python[pydantic-ai,fastmcp,langchain,livekit]" haystack-ai
    python3 benchmark/prepare.py
    python3 benchmark/frameworks.py [DATA_DIR]        (default: benchmark/data, about 25 minutes)
    python3 benchmark/frameworks.py DATA_DIR agent    (only the searches that a model wrote, 2 minutes)

Every framework runs its own code: `keywords_search`, the function behind
`ToolSearch(strategy="keywords")`, the index of `BM25SearchTransform`,
`BM25ToolRetriever`, the default of `ToolSearchMiddleware`, `BM25SearchStrategy`,
the default of `ToolSearchToolset`, and the search tool of `SearchableToolset`.
"""

import asyncio
import logging
import os
import re
import sys
import warnings
from types import SimpleNamespace

from fastmcp.server.transforms.search import BM25SearchTransform
from fastmcp.tools import Tool
from haystack.tools import SearchableToolset
from haystack.tools import Tool as HaystackTool
from langchain.agents.middleware import BM25ToolRetriever
from langchain_core.tools import StructuredTool
from livekit.agents.beta.toolsets.tool_search import BM25SearchStrategy, SearchItem
from pydantic_ai.tools import ToolDefinition
from pydantic_ai.toolsets._tool_search import keywords_search

from shared import HERE, LANGUAGES, SENTENCES, load, percent, recorded, sets, table, without_fillers, written
from toolcue.livekit import ToolcueSearchStrategy
from toolcue.pydantic_ai import search


def parameters(schema):
    """The names and descriptions that LiveKit Agents reads of a schema."""
    own = schema.get("properties") or {}
    return {name: (value.get("description") or "") if isinstance(value, dict) else "" for name, value in own.items()}


def methods(tools, names):
    definitions = [ToolDefinition(name=n, description=t["description"], parameters_json_schema=t["schema"])
                   for n, t in zip(names, tools)]
    bm25 = BM25SearchTransform(max_results=10)
    asyncio.run(bm25._search([Tool(name=n, description=t["description"], parameters=t["schema"])
                              for n, t in zip(names, tools)], "build the index"))
    langchain = [StructuredTool(name=n, description=t["description"] or " ", func=lambda: None,
                                args_schema={"type": "object", "properties": t["schema"].get("properties") or {}})
                 for n, t in zip(names, tools)]
    retriever = BM25ToolRetriever(k=5)
    items = [SearchItem(None, n, t["description"] or "", parameters(t["schema"])) for n, t in zip(names, tools)]
    livekit, livekit_toolcue = BM25SearchStrategy(), ToolcueSearchStrategy()
    livekit.build_index(items)
    livekit_toolcue.build_index(items)
    context = SimpleNamespace(discovered_tool_names=set())
    haystack = SearchableToolset(
        [HaystackTool(n, t["description"] or " ", {"type": "object"}, lambda: None) for n, t in zip(names, tools)],
        search_threshold=1,
    )
    haystack.warm_up()
    [find_in_haystack] = haystack
    return {
        "Pydantic AI, `keywords`": lambda text: keywords_search(context, [text], definitions),
        "FastMCP, `BM25SearchTransform`": lambda text: [names[i] for i in bm25._index.query(text, 10)],
        "LangChain, `BM25ToolRetriever`": lambda text: [hit.tool.name for hit in retriever.retrieve(text, langchain, None)],
        "LiveKit Agents, `BM25SearchStrategy`": lambda text: [i.name for i in livekit.search(text, items, 5)],
        "Haystack, `SearchableToolset`": lambda text: found_in(find_in_haystack.invoke(tool_keywords=text, k=5)),
        "LiveKit Agents with toolcue": lambda text: [i.name for i in livekit_toolcue.search(text, items, 5)],
        "The others with toolcue": lambda text: search(context, [text], definitions),
    }


def found_in(answer):
    """The names in the answer of Haystack's search tool."""
    found = re.search(r"tool\(s\): (.*)\. Use them", answer)
    return found[1].split(", ") if found else []


def words(name):
    return " ".join(re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+", name)).lower()


def lookups(folder):
    tools, names, _ = load(folder, "livemcpbench")
    own = [t["name"] for t in tools]
    good = [{n for n, o in zip(names, own) if o == wanted} for wanted in own]
    rows = {}
    for method, find in methods(tools, names).items():
        for queries in (names, own, [words(o) for o in own]):
            found = [find(q) for q in queries]
            rows.setdefault(method, []).extend(
                [percent(bool(f) and f[0] in g for f, g in zip(found, good)),
                 percent(bool(g & set(f[:5])) for f, g in zip(found, good))])
    columns = [f"{q}, {place}" for q in ("`calendar_create_event`", "`create_event`", "`create event`")
               for place in ("first", "in 5")]
    table(f"Looking up the {len(tools)} tools of livemcpbench by name, %", columns, rows)


def main():
    logging.disable(logging.WARNING)
    warnings.filterwarnings("ignore")
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    recorded(folder, methods)
    written(folder, methods)
    if sys.argv[2:] == ["agent"]:
        return
    lookups(folder)
    sets(folder, methods, "Other languages", LANGUAGES)
    sets(folder, methods, "Requests as they are", SENTENCES)
    sets(folder, methods, "Requests without filler words", SENTENCES, without_fillers)


if __name__ == "__main__":
    main()
