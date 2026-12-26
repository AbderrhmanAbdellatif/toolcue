"""Do examples of searches in a description also help searches by meaning, which had no part in choosing them?

    node benchmark/findable.mjs                    (writes findable.json)
    python3 benchmark/findable.py [DATA_DIR]       (needs the packages of embed.py, about 4 minutes)
"""

import json
import os
import sys

import numpy

from embed import MODELS, Model, text_of
from shared import HERE, load

PLACES = 5
DRAWS = 4000


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    kept = os.environ.get("TOOLCUE_MODELS", os.path.join(HERE, "models"))
    with open(os.path.join(HERE, "findable.json"), encoding="utf-8") as file:
        study = json.load(file)
    tools, _, _ = load(folder, "ots_mcp_1k")
    print(f"| Model | As it is, % | With 3 examples, % | Gain, 95% interval | Better, worse |\n|---|{'---:|' * 4}")
    for name, about in MODELS.items():
        model = Model(os.path.join(kept, name), *about)
        read = lambda tool: model.before_tool + text_of(tool)
        vectors = model.embed([read(tool) for tool in tools])
        before, after = [], []
        for place, tasks in study["tasks"].items():
            place = int(place)
            changed = vectors.copy()
            [changed[place]] = model.embed([read({**tools[place], "description": study["changed"][str(place)]})])
            for rates, own in (before, vectors), (after, changed):
                rates.append(numpy.mean([shown(model, own, place, texts) for texts in tasks]))
        gains = numpy.array(after) - before
        draws = numpy.random.default_rng(1).choice(gains, (DRAWS, len(gains))).mean(axis=1)
        low, high = numpy.quantile(draws, [0.025, 0.975])
        print(f"| {name} | {percent(before)} | {percent(after)} | {percent(gains)} ({percent(low)} to {percent(high)}) "
              f"| {(gains > 0).sum()}, {(gains < 0).sum()} |")


def shown(model, vectors, place, texts):
    """Whether one of the texts has the tool among its first results."""
    scores = vectors @ model.embed([model.before_request + text for text in texts]).T
    return (scores > scores[place]).sum(axis=0).min() < PLACES


def percent(values):
    return f"{100 * numpy.mean(values):.1f}"


if __name__ == "__main__":
    main()
