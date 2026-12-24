"""Compare toolcue with the search of Pydantic AI, FastMCP, LangChain and LiveKit Agents.

    pip install "./python[pydantic-ai,fastmcp,langchain,livekit]"
    python3 benchmark/prepare.py
    python3 benchmark/frameworks.py [DATA_DIR]        (default: benchmark/data, about 25 minutes)

Every framework runs its own code: `keywords_search`, the function behind
`ToolSearch(strategy="keywords")`, the index of `BM25SearchTransform`,
`BM25ToolRetriever`, the default of `ToolSearchMiddleware`, and
`BM25SearchStrategy`, the default of `ToolSearchToolset`.
"""

import asyncio
import json
import logging
import os
import re
import sys
import warnings
from types import SimpleNamespace

from fastmcp.server.transforms.search import BM25SearchTransform
from fastmcp.tools import Tool
from langchain.agents.middleware import BM25ToolRetriever
from langchain_core.tools import StructuredTool
from livekit.agents.beta.toolsets.tool_search import BM25SearchStrategy, SearchItem
from pydantic_ai.tools import ToolDefinition
from pydantic_ai.toolsets._tool_search import keywords_search

from toolcue.livekit import ToolcueSearchStrategy
from toolcue.pydantic_ai import search

HERE = os.path.dirname(os.path.abspath(__file__))
FILLERS = set(open(os.path.join(HERE, "fillers.txt"), encoding="utf-8").read().split())
SENTENCES = ["ots_mcp_1k", "livemcpbench", "toolret_toolbench", "toolret_apibank", "toolret_toolink",
             "toolret_gorilla", "bfcl_live", "seal_test", "metatool_multi"]
LANGUAGES = ["acebench_zh", "itc_zh", "arabic_test"]


def load(folder, name):
    data = json.load(open(os.path.join(folder, name + ".json"), encoding="utf-8"))
    clean = lambda text: re.sub(r"[^\w.-]+", "_", text).strip("_") or "tool"
    names = [clean(f"{t['server']}_{t['name']}" if t["server"] else t["name"]) for t in data["tools"]]
    names = [n if names.index(n) == i else f"{n}_{i}" for i, n in enumerate(names)]
    requests = [(q["q"], [{names[i] for i in gold} for gold in q["gold"]]) for q in data["queries"]]
    return data["tools"], names, requests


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
    return {
        "Pydantic AI, `keywords`": lambda text: keywords_search(context, [text], definitions),
        "FastMCP, `BM25SearchTransform`": lambda text: [names[i] for i in bm25._index.query(text, 10)],
        "LangChain, `BM25ToolRetriever`": lambda text: [hit.tool.name for hit in retriever.retrieve(text, langchain, None)],
        "LiveKit Agents, `BM25SearchStrategy`": lambda text: [i.name for i in livekit.search(text, items, 5)],
        "LiveKit Agents with toolcue": lambda text: [i.name for i in livekit_toolcue.search(text, items, 5)],
        "The others with toolcue": lambda text: search(context, [text], definitions),
    }


def complete(found, needed):
    left = list(needed)
    for name in found[:5]:
        match = next((gold for gold in left if name in gold), None)
        if match:
            left.remove(match)
    return not left


def table(title, columns, rows):
    print(f"\n### {title}\n\n| Search | {' | '.join(columns)} |\n|---|{'---:|' * len(columns)}")
    for name, values in rows.items():
        print(f"| {name} | {' | '.join(f'{v:.1f}' for v in values)} |", flush=True)


def percent(hits):
    hits = list(hits)
    return 100 * sum(hits) / len(hits)


def sets(folder, title, datasets, rewrite=lambda text: text):
    rows = {}
    for dataset in datasets:
        tools, names, requests = load(folder, dataset)
        for name, find in methods(tools, names).items():
            rows.setdefault(name, []).append(percent(complete(find(rewrite(q)), needed) for q, needed in requests))
    means = {"Mean of the first 6": 6, "Mean": len(datasets)} if len(datasets) > 6 else {}
    for values in rows.values():
        values += [sum(values[:n]) / n for n in means.values()]
    table(f"{title}: every needed tool in the first 5, % of requests", [*datasets, *means], rows)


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
                [percent(f[:1] and f[0] in g for f, g in zip(found, good)),
                 percent(bool(g & set(f[:5])) for f, g in zip(found, good))])
    columns = [f"{q}, {place}" for q in ("`calendar_create_event`", "`create_event`", "`create event`")
               for place in ("first", "in 5")]
    table(f"Looking up the {len(tools)} tools of livemcpbench by name, %", columns, rows)


def main():
    logging.disable(logging.WARNING)
    warnings.filterwarnings("ignore")
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    lookups(folder)
    sets(folder, "Other languages", LANGUAGES)
    sets(folder, "Requests as they are", SENTENCES)
    sets(folder, "Requests without filler words", SENTENCES,
         lambda text: " ".join(w for w in re.findall(r"\w+", text) if w.lower() not in FILLERS) or text)


if __name__ == "__main__":
    main()
