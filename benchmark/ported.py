"""What the searches of the Python frameworks find in `cases.json`, for `ported.mjs`.

    python3 benchmark/ported.py > benchmark/ported-python.json    (needs the packages of frameworks.py)
"""

import json
import logging
import os
import sys
import warnings

from frameworks import methods
from shared import HERE

NAMES = {
    "Pydantic AI, `keywords`": "Pydantic AI",
    "FastMCP, `BM25SearchTransform`": "FastMCP",
    "LangChain, `BM25ToolRetriever`": "LangChain",
    "LiveKit Agents, `BM25SearchStrategy`": "LiveKit Agents",
    "Haystack, `SearchableToolset`": "Haystack",
}


def main():
    logging.disable(logging.WARNING)
    warnings.filterwarnings("ignore")
    with open(os.path.join(HERE, "cases.json"), encoding="utf-8") as file:
        cases = json.load(file)
    found = {name: [] for name in NAMES.values()}
    for case in cases:
        names = [f"{t['server']}_{t['name']}" if t["server"] else t["name"] for t in case["tools"]]
        places = {name: place for place, name in enumerate(names)}
        searches = methods(case["tools"], names)
        for title, name in NAMES.items():
            found[name].append([[places[hit] for hit in searches[title](text)] for text in case["texts"]])
    json.dump(found, sys.stdout)


if __name__ == "__main__":
    main()
