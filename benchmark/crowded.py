"""What a larger catalog does to the results.

    pip install ./python onnxruntime "tokenizers>=1"
    python3 benchmark/prepare.py
    python3 benchmark/crowded.py [DATA_DIR]        (default: benchmark/data, 20 minutes)

The requests and the tools that they need stay the same. The tools of all other datasets join them,
in an order drawn by lot, until the catalog has 3,000, 10,000 or 25,000 tools. A tool with the name or
the description of a needed one is left out, because it could be right as well. Others that would also
do may be left, so the numbers for large catalogs are a little too low, for all searches alike.
"""

import os
import random
import sys

import embed
from shared import HERE, complete, in_turns, load, percent, table
from tasks import bm25
from toolcue import Index

SETS = {"ots_mcp_1k_searches": "OTS-MCP-1k, a model's searches", "livemcpbench_searches": "LiveMCPBench, a model's searches",
        "ots_mcp_1k": "OTS-MCP-1k, questions", "bfcl_live": "BFCL live, questions"}
MORE = ["toolret_toolbench", "seal_test", "toolret_apigen", "itc_all", "toolret_toolink", "toolret_gorilla",
        "bfcl_live", "ots_mcp_1k", "livemcpbench", "metatool_multi"]
SIZES = [None, 3000, 10_000, 25_000]
MOST = 300
MODEL = "bge-small-en-v1.5"


def crowd(folder, tools, names, needed):
    """The tools of the other datasets, each under a name of its own."""
    taken = set(names) | {tool["name"] for tool in tools}
    right = {(tool["description"] or "").lower() for tool, name in zip(tools, names) if name in needed}
    others = [pair for dataset in MORE for pair in zip(*load(folder, dataset)[:2])]
    random.Random(1).shuffle(others)
    for tool, name in others:
        if name not in taken and tool["name"] not in taken and (tool["description"] or "").lower() not in right:
            taken |= {name, tool["name"]}
            yield tool, name


def searches(model, tools, names):
    clean = [{"name": name, "description": tool["description"] or "", "schema": tool["schema"] or {}}
             for tool, name in zip(tools, names)]
    index = Index()
    index.add([{**tool, "inputSchema": tool["schema"]} for tool in clean])
    deep = lambda text: [hit.name for hit in index.search_all(text, embed.DEPTH)]
    near = in_turns(model.search(tools, names))
    return {"toolcue": deep, "BM25": in_turns(bm25(clean)), MODEL: near, f"toolcue with {MODEL}": embed.fused(deep, near)}


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    kept = os.environ.get("TOOLCUE_MODELS", os.path.join(HERE, "models"))
    model = embed.Model(os.path.join(kept, MODEL), *embed.MODELS[MODEL])
    for dataset, title in SETS.items():
        tools, names, requests = load(folder, dataset)
        requests = requests if len(requests) <= MOST else random.Random(1).sample(requests, MOST)
        needed = {name for _, golds in requests for gold in golds for name in gold}
        others = list(crowd(folder, tools, names, needed))
        columns, rows = [], {}
        for size in SIZES:
            more = others[:max(0, (size or 0) - len(tools))]
            own = tools + [tool for tool, _ in more], names + [name for _, name in more]
            columns.append(f"{len(own[0]):,} tools")
            for search, find in searches(model, *own).items():
                rows.setdefault(search, []).append(percent(complete(find(text), golds) for text, golds in requests))
        table(f"{title}: every needed tool in the first 5, % of {len(requests)} requests", columns, rows)


if __name__ == "__main__":
    main()
