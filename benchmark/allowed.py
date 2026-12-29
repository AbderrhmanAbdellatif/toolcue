"""How well a search works for users who may use only some of the tools.

    pip install ./python
    python3 benchmark/prepare.py
    python3 benchmark/allowed.py [DATA_DIR]        (default: benchmark/data, 2 minutes)

Each request comes from a user of its own, who may use the tools that it needs and a part of all
others, drawn by lot: whole servers where the data has servers, and single tools where it has none.
There are three ways to search for such a user:

- Search among all tools, and take out of the five results what the user may not use.
- Search with `allowed`, which leaves these tools out before the results are counted.
- Search an index that has only the tools of this user, so the others cannot change anything.

The last column says how often the first five of the last two ways are not the same. The tools that
a user may not use are then in the way of the order, because they say how rare a word is.
"""

import os
import random
import sys

from shared import HERE, complete, load, percent, table
from toolcue import Index

SETS = {"bfcl_written": "BFCL, tuning", "seal_dev": "Seal-Tools, tuning", "metatool_single": "MetaTool, tuning",
        "arabic_dev": "Arabic, tuning", "ots_mcp_1k_searches": "OTS-MCP-1k, a model's searches",
        "livemcpbench_searches": "LiveMCPBench, a model's searches", "itc_all_searches": "ITC, a model's searches",
        "bfcl_live": "BFCL live", "metatool_multi": "MetaTool, two tools", "acebench_zh": "ACEBench, Chinese"}
MOST = 400


def group(tool, name):
    """The server of a tool. In OTS-MCP-1k it is the first part of the name."""
    return tool["server"] or (name.split("-")[0] if "-" in name else name)


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    for part in (0.02, 0.1, 0.5):
        rows = {}
        for dataset, title in SETS.items():
            tools, names, requests = load(folder, dataset)
            definitions = {name: {"name": name, "description": tool["description"], "inputSchema": tool["schema"]}
                           for tool, name in zip(tools, names)}
            groups = {name: group(tool, name) for tool, name in zip(tools, names)}
            everything = sorted(set(groups.values()))
            whole = Index()
            whole.add(list(definitions.values()))
            rng = random.Random(1)
            after, before, alone, other = [], [], [], []
            for text, needed in requests if len(requests) <= MOST else rng.sample(requests, MOST):
                mine = {name for name in everything if rng.random() < part}
                mine |= {groups[name] for gold in needed for name in gold}
                may = lambda name: groups[name] in mine
                own = Index()
                own.add([tool for name, tool in definitions.items() if may(name)])
                shown = [hit.name for hit in whole.search_all(text, 5)]
                found = [hit.name for hit in whole.search_all(text, 5, allowed=lambda hit: may(hit.name))]
                same = [hit.name for hit in own.search_all(text, 5)]
                after.append(complete(list(filter(may, shown)), needed))
                before.append(complete(found, needed))
                alone.append(complete(same, needed))
                other.append(found != same)
            rows[title] = [percent(after), percent(before), percent(alone), percent(other)]
        rows["Mean"] = [sum(column) / len(rows) for column in zip(*rows.values())]
        columns = ["Taken out of the results", "`allowed`", "An index of their own", "Other first five"]
        table(f"Users who may use {part:.0%} of the others: every needed tool in the first 5, %", columns, rows)


if __name__ == "__main__":
    main()
