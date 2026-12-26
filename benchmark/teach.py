"""What the searches of one model teach an index for those of another one.

    pip install toolcue
    python3 benchmark/prepare.py                  (the data of the other benchmarks)
    python3 benchmark/teach.py [DATA_DIR]         (default: benchmark/data, about 1 minute)

One model searches for one half of the requests, drawn by lot, and the index learns as an agent can
teach it: each needed tool that the search showed among its first five. Then another model searches,
for the same requests and for the other half. It had the same instructions, but its words are its own.
"""

import json
import os
import random
import sys
from statistics import mean

from shared import HERE, complete, load, percent, table
from toolcue import Index

SETS = {"ots_mcp_1k": "OTS-MCP-1k", "livemcpbench": "LiveMCPBench", "itc_all": "ITC, other script"}
FILES = ["searches.json", "searches-claude-sonnet-5-6.json", "searches-claude-haiku-5-5.json"]
DRAWS = 10


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    models = {}
    for file in FILES:
        written = json.load(open(os.path.join(HERE, file), encoding="utf-8"))
        models[written["model"]] = written["searches"]
    for title, asked_again in ("The same requests", True), ("New requests", False):
        rows = {}
        for dataset in SETS:
            tools, names, requests = load(folder, dataset)
            definitions = [
                {"name": name, "description": tool["description"], "inputSchema": tool["schema"]}
                for tool, name in zip(tools, names)
            ]
            fresh = Index()
            fresh.add(definitions)
            find = lambda index, lines: [hit.name for hit in index.search_all(lines, 5)]
            for student, searches in models.items():
                numbers = list(searches[dataset])
                before, after = [], []
                for draw in range(DRAWS):
                    half = set(random.Random(draw).sample(numbers, len(numbers) // 2))
                    tested = [number for number in numbers if (number in half) == asked_again]
                    asks = [(searches[dataset][number], requests[int(number)][1]) for number in tested]
                    before.append(percent(complete(find(fresh, lines), needed) for lines, needed in asks))
                    for teacher in models.keys() - {student}:
                        index = Index()
                        index.add(definitions)
                        for number in sorted(half, key=int):
                            lines, needed = models[teacher][dataset][number], requests[int(number)][1]
                            shown = find(fresh, lines)
                            for name in filter(None, (next(filter(gold.__contains__, shown), None) for gold in needed)):
                                index.learn("\n".join(lines), name)
                        after.append(percent(complete(find(index, lines), needed) for lines, needed in asks))
                rows.setdefault(student, []).append(f"{mean(before):.1f} → {mean(after):.1f}")
        table(f"{title}: every needed tool in the first 5 before and after, %", SETS.values(), rows)


if __name__ == "__main__":
    main()
