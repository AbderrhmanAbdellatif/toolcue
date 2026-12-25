"""How sure are the differences between the searches? Means over several models, with 95% intervals.

    python3 intervals.py outcomes/*.jsonl                                (needs numpy)

`outcomes` has a file for each model that wrote searches. To make such files:

    TOOLCUE_DETAILS=opus.jsonl cargo run --release --features ratel -- data agent
    TOOLCUE_DETAILS=opus.jsonl python3 frameworks.py data agent          (and so on, for every program)
    python3 intervals.py opus.jsonl sonnet.jsonl haiku.jsonl

With `TOOLCUE_DETAILS`, the programs add the outcome of each task to a file. Give the file of
each model that wrote searches. The tasks are drawn again 10,000 times, each with the outcomes
of all models, so that a hard task stays hard for every search.
"""

import json
import sys

import numpy

DRAWS = 10_000
SETS = {"ots_mcp_1k_searches": "OTS-MCP-1k", "livemcpbench_searches": "LiveMCPBench", "itc_all_searches": "ITC"}
OURS = "toolcue"


def read(paths):
    """For each search and set the outcomes, a row for each model and a column for each task."""
    found = {}
    for path in paths:
        with open(path, encoding="utf-8") as file:
            for line in file:
                one = json.loads(line)
                found.setdefault(one["search"], {}).setdefault(one["set"], {})[path] = one["hits"]
    return {name: {key: 100 * numpy.array(list(rows.values())) for key, rows in sets.items()} for name, sets in found.items()}


def interval(values):
    return "{:.1f} to {:.1f}".format(*numpy.percentile(values, [2.5, 97.5]))


def table(title, heads, rows):
    print(f"\n### {title}\n\n| {' | '.join(heads)} |\n|---|{'---:|' * (len(heads) - 1)}")
    for row in rows:
        print(f"| {' | '.join(row)} |")


def main():
    found = read(sys.argv[1:])
    random = numpy.random.default_rng(0)
    draws = {key: None for key in [*SETS, "recorded"]}
    for key in draws:
        tasks = found[OURS][key].shape[1]
        draws[key] = random.integers(0, tasks, (DRAWS, tasks))

    def drawn(name, key):
        """The mean of a search in each draw of the tasks."""
        return found[name][key].mean(0)[draws[key]].mean(1)

    means = {name: numpy.mean([sets[key].mean() for key in SETS]) for name, sets in found.items() if SETS.keys() <= sets.keys()}
    order = sorted(means, key=lambda name: -means[name])

    heads = ["Search", *(f"{label}: {what}" for label in SETS.values() for what in ("request", "a model's words")), "Mean", "Recorded agent"]
    table("Every needed tool in the first 5, %", heads, [
        [name, *(f"{found[name][key + end].mean():.1f}" for key in SETS for end in (", request", "")),
         f"{means[name]:.1f}", f"{found[name]['recorded'].mean():.1f}"]
        for name in order
    ])
    heads = ["Search", *SETS.values(), "Mean", "Recorded agent"]
    table("A model's words, 95% intervals", heads, [
        [name, *(interval(drawn(name, key)) for key in SETS), interval(sum(drawn(name, key) for key in SETS) / len(SETS)),
         interval(drawn(name, "recorded"))]
        for name in order
    ])

    def gap(name, keys):
        value = sum(found[name][key].mean() - found[OURS][key].mean() for key in keys) / len(keys)
        ends = numpy.percentile(sum(drawn(name, key) - drawn(OURS, key) for key in keys) / len(keys), [2.5, 97.5])
        return "{:+.1f} ({:+.1f} to {:+.1f})".format(value, *ends)

    table(f"The same minus {OURS}, in points", heads, [
        [name, *(gap(name, [key]) for key in SETS), gap(name, list(SETS)), gap(name, ["recorded"])]
        for name in order if name != OURS
    ])


if __name__ == "__main__":
    main()
