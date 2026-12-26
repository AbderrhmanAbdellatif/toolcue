"""How long the tool searches of the Python projects take.

    pip install "./python[pydantic-ai,fastmcp,langchain,livekit]" haystack-ai
    python3 benchmark/prepare.py
    python3 benchmark/speed.py [DATA_DIR]        (default: benchmark/data, about 5 minutes)

Each search starts in a process of its own, like an agent that somebody has just opened. The tools
are there in the form that the project wants, and the clock runs until the first result. So the
first search includes the index, if there is one. Then comes the mean of the searches after it.
The searches are the lines that Claude Opus 5.6 wrote for OTS-MCP-1k.
"""

import asyncio
import json
import logging
import os
import subprocess
import sys
import time
import warnings
from statistics import median
from types import SimpleNamespace

from shared import HERE, load

RUNS = 3
SIZES = {1_000: "ots_mcp_1k", 10_000: "toolret_toolbench"}
LINES = 100


def toolcue(tools):
    from toolcue import Index

    own = [{"name": t["name"], "description": t["description"], "inputSchema": t["schema"]} for t in tools]

    def start():
        index = Index()
        index.add(own)
        return lambda text: index.search(text, 5)

    return start


def pydantic_ai(tools):
    from pydantic_ai.tools import ToolDefinition
    from pydantic_ai.toolsets._tool_search import keywords_search

    context = SimpleNamespace(discovered_tool_names=set())
    own = [ToolDefinition(name=t["name"], description=t["description"], parameters_json_schema=t["schema"])
           for t in tools]
    return lambda: lambda text: keywords_search(context, [text], own)


def fastmcp(tools):
    from fastmcp.server.transforms.search import BM25SearchTransform
    from fastmcp.tools import Tool

    own = [Tool(name=t["name"], description=t["description"], parameters=t["schema"]) for t in tools]

    def start():
        transform = BM25SearchTransform(max_results=5)
        loop = asyncio.new_event_loop()
        return lambda text: loop.run_until_complete(transform._search(own, text))

    return start


def langchain(tools):
    from langchain.agents.middleware import BM25ToolRetriever
    from langchain_core.tools import StructuredTool

    own = [StructuredTool(name=t["name"], description=t["description"] or " ", func=lambda: None,
                          args_schema={"type": "object", "properties": t["schema"].get("properties") or {}})
           for t in tools]

    def start():
        retriever = BM25ToolRetriever(k=5)
        return lambda text: retriever.retrieve(text, own, None)

    return start


def livekit(tools):
    from livekit.agents.beta.toolsets.tool_search import BM25SearchStrategy, SearchItem

    def parameters(schema):
        fields = schema.get("properties") or {}
        return {name: (value.get("description") or "") if isinstance(value, dict) else ""
                for name, value in fields.items()}

    own = [SearchItem(None, t["name"], t["description"] or "", parameters(t["schema"])) for t in tools]

    def start():
        strategy = BM25SearchStrategy()
        strategy.build_index(own)
        return lambda text: strategy.search(text, own, 5)

    return start


def haystack(tools):
    from haystack.tools import SearchableToolset, Tool

    own = [Tool(t["name"], t["description"] or " ", {"type": "object"}, lambda: None) for t in tools]

    def start():
        toolset = SearchableToolset(own, search_threshold=1)
        toolset.warm_up()
        [search] = toolset
        return lambda text: search.invoke(tool_keywords=text, k=5)

    return start


SEARCHES = {
    "toolcue": toolcue,
    "Pydantic AI, `keywords`": pydantic_ai,
    "FastMCP": fastmcp,
    "LangChain": langchain,
    "LiveKit Agents": livekit,
    "Haystack": haystack,
}


def measure(folder, name, size):
    tools, names, _ = load(folder, SIZES[size])
    tools = [{**tool, "name": name, "schema": tool["schema"] or {}} for tool, name in zip(tools[:size], names)]
    written = json.load(open(os.path.join(folder, "ots_mcp_1k_searches.json"), encoding="utf-8"))
    lines = [line for query in written["queries"] for line in query["q"].splitlines() if line][:LINES]
    start = SEARCHES[name](tools)

    def seconds(work):
        begin = time.perf_counter()
        work()
        return time.perf_counter() - begin

    made = []

    def first():
        made.append(start())
        made[0](lines[0])

    def all():
        for line in lines:
            made[0](line)

    return seconds(first) * 1e3, (all(), seconds(all))[1] * 1e3 / len(lines)


def short(ms):
    return f"{ms:.2g}" if ms < 1 else f"{ms:.{int(ms < 10)}f}"


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    if len(sys.argv) > 2:
        logging.disable(logging.WARNING)
        warnings.filterwarnings("ignore")
        print(json.dumps(measure(folder, sys.argv[2], int(sys.argv[3]))))
        return
    heads = [head for size in SIZES for head in (f"{size} tools: first search", "each other")]
    print(f"| Search, in milliseconds | {' | '.join(heads)} |\n|---|{'---:|' * len(heads)}")
    for name in SEARCHES:
        cells = []
        for size in SIZES:
            command = [sys.executable, __file__, folder, name, str(size)]
            runs = [json.loads(subprocess.check_output(command, stderr=subprocess.DEVNULL).splitlines()[-1])
                    for _ in range(RUNS)]
            cells += [short(median(times)) for times in zip(*runs)]
        print(f"| {name} | {' | '.join(cells)} |", flush=True)


if __name__ == "__main__":
    main()
