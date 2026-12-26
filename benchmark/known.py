"""Do the searches that toolcue knows also help searches by meaning, which had no part in writing them?

    python3 benchmark/known.py [DATA_DIR]          (needs the packages of embed.py, about 5 minutes)

It is the test of known.mjs, with the first five results of three embedding models.
"""

import json
import os
import re
import sys

import numpy

from embed import MODELS, Model, text_of
from shared import HERE, load, read

sys.path.append(os.path.join(HERE, "..", "python", "toolcue"))
from _known import known

PLACES = 5
WRITERS = ["searches-claude-sonnet-5-6.json", "searches-claude-haiku-5-5.json"]


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    kept = os.environ.get("TOOLCUE_MODELS", os.path.join(HERE, "models"))
    # One of them is in BENCHMARK.md, which the writer of the examples had read.
    asked = [query for query in read(folder, "livemcp_agent")["queries"] if "meeting point" not in query["q"]]
    bench = read(folder, "livemcpbench")
    tools, _, _ = load(folder, "livemcpbench")
    better = [with_examples(tool, own) for tool, own in zip(tools, examples(bench["tools"]))]
    print(
        "| Model | The agent | with examples | Claude Sonnet 5.6 | with examples | Claude Haiku 5.5 | with examples |"
    )
    print(f"|---|{'---:|' * 6}")
    for name, about in MODELS.items():
        model = Model(os.path.join(kept, name), *about)
        rates = []
        for some in tools, better:
            vectors = model.embed([model.before_tool + text_of(tool) for tool in some])
            found = first(model, vectors, [query["q"] for query in asked])
            agent = [
                any(place in places for place in sum(query["gold"], []))
                for query, places in zip(asked, found)
            ]
            rates.append([agent, *(tasks(model, vectors, bench["queries"], writer) for writer in WRITERS)])
        cells = [f"{100 * numpy.mean(rate):.1f}" for pair in zip(*rates) for rate in pair]
        print(f"| {name} | {' | '.join(cells)} |", flush=True)


def tasks(model, vectors, requests, writer):
    """For each task, the share of the needed tools that its searches show."""
    with open(os.path.join(HERE, writer), encoding="utf-8") as file:
        texts = json.load(file)["searches"]["livemcpbench"]
    rates = []
    for at, request in enumerate(requests):
        places = set().union(*first(model, vectors, texts[str(at)]))
        rates.append(numpy.mean([not places.isdisjoint(right) for right in request["gold"]]))
    return rates


def first(model, vectors, texts):
    scores = vectors @ model.embed([model.before_request + text for text in texts]).T
    return [set(numpy.argsort(-column)[:PLACES].tolist()) for column in scores.T]


def examples(tools):
    names = {}
    for tool in tools:
        names.setdefault(tool["server"], []).append(tool["name"])
    return [known(tool["server"], names[tool["server"]])[tool["name"]] for tool in tools]


def with_examples(tool, texts):
    """After the first paragraph, as `toolcue wrap` puts them."""
    [start, *rest] = re.split(r"(?=\n[^\S\n]*\n)", (tool.get("description") or "").rstrip(), maxsplit=1)
    return {**tool, "description": f"{start}\nFor example: {'; '.join(texts)}.{''.join(rest)}"}


if __name__ == "__main__":
    main()
