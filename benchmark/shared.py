"""What the comparisons in Python have in common: the data and the tables."""

import json
import os
import re
from itertools import zip_longest

HERE = os.path.dirname(os.path.abspath(__file__))
FILLERS = set(open(os.path.join(HERE, "fillers.txt"), encoding="utf-8").read().split())
SENTENCES = ["ots_mcp_1k", "livemcpbench", "toolret_toolbench", "toolret_apibank", "toolret_toolink",
             "toolret_gorilla", "bfcl_live", "seal_test", "metatool_multi"]
LANGUAGES = ["acebench_zh", "itc_zh", "arabic_test"]
WRITTEN = ["ots_mcp_1k_searches", "livemcpbench_searches", "itc_all_searches"]


def read(folder, name):
    with open(os.path.join(folder, name + ".json"), encoding="utf-8") as file:
        return json.load(file)


def load(folder, name):
    data = read(folder, name)
    clean = lambda text: re.sub(r"[^\w.-]+", "_", text).strip("_") or "tool"
    names = [clean(f"{t['server']}_{t['name']}" if t["server"] else t["name"]) for t in data["tools"]]
    names = [n if names.index(n) == i else f"{n}_{i}" for i, n in enumerate(names)]
    requests = [(q["q"], [{names[i] for i in gold} for gold in q["gold"]]) for q in data["queries"]]
    return data["tools"], names, requests


def without_fillers(text):
    return " ".join(w for w in re.findall(r"\w+", text) if w.lower() not in FILLERS) or text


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
        cells = (value if isinstance(value, str) else f"{value:.1f}" for value in values)
        print(f"| {name} | {' | '.join(cells)} |", flush=True)


def percent(hits):
    hits = list(hits)
    return 100 * sum(hits) / len(hits)


def keep(search, dataset, hits):
    """Adds the outcome of each task to the file that TOOLCUE_DETAILS names."""
    if path := os.environ.get("TOOLCUE_DETAILS"):
        with open(path, "a", encoding="utf-8") as file:
            print(json.dumps({"search": search, "set": dataset, "hits": [int(hit) for hit in hits]}), file=file)


def in_turns(find):
    """Takes each line as a search of its own, and first the best result of each. The others need this."""

    def search(text):
        found = zip_longest(*map(find, text.split("\n")))
        return list(dict.fromkeys(name for names in found for name in names if name))

    return search


def written(folder, methods):
    """The requests themselves, and the searches that a model wrote for them."""
    rows = {}
    for dataset in WRITTEN:
        tools, names, requests = load(folder, dataset)
        queries = read(folder, dataset)["queries"]
        for name, find in methods(tools, names).items():
            several = find if "toolcue" in name else in_turns(find)
            before = [complete(find(q["request"]), needed) for q, (_, needed) in zip(queries, requests)]
            after = [complete(several(lines), needed) for lines, needed in requests]
            keep(name, dataset + ", request", before)
            keep(name, dataset, after)
            rows.setdefault(name, []).append(f"{percent(before):.1f} → {percent(after):.1f}")
    title = "The request itself → what a model searched for: every needed tool in the first 5, % of requests"
    table(title, WRITTEN, rows)


def sets(folder, methods, title, datasets, rewrite=lambda text: text):
    rows = {}
    for dataset in datasets:
        tools, names, requests = load(folder, dataset)
        for name, find in methods(tools, names).items():
            rows.setdefault(name, []).append(percent(complete(find(rewrite(q)), needed) for q, needed in requests))
    means = {"Mean of the first 6": 6, "Mean": len(datasets)} if len(datasets) > 6 else {}
    for values in rows.values():
        values += [sum(values[:n]) / n for n in means.values()]
    table(f"{title}: every needed tool in the first 5, % of requests", [*datasets, *means], rows)


def recorded(folder, methods):
    """The searches of an agent that LiveMCPBench recorded: do they find a tool that the task needs?"""
    tools, names, requests = load(folder, "livemcp_agent")
    first = [q["first"] for q in read(folder, "livemcp_agent")["queries"]]
    rows = {}
    for name, find in methods(tools, names).items():
        found = [[tool in needed for tool in find(text)] for text, [needed] in requests]
        starts = [hits for hits, is_first in zip(found, first) if is_first]
        keep(name, "recorded", [any(hits[:3]) for hits in starts])
        rows[name] = [percent(any(hits[:places]) for hits in some) for some in (starts, found) for places in (1, 3)]
    columns = [f"{which}, {place}" for which in (f"First search of {sum(first)} tasks", f"All {len(first)} searches")
               for place in ("first place", "first 3")]
    table("A recorded agent: searches that found a tool which the task needs, %", columns, rows)
