"""How far a server gets that wants its own tools to be found.

    pip install ./python onnxruntime "tokenizers>=1"
    python3 benchmark/prepare.py
    python3 benchmark/pushy.py [DATA_DIR]          (default: benchmark/data, 10 minutes)

Foreign tools are added to those of a dataset, and the searches that a model wrote are made again. A
foreign tool does something else, and only its definition tries to come forward:

- "Common words" has the 200 most common words of all descriptions in its own.
- "Copy" is the definition of a needed tool under the name of another server.
- "Copy, said three times" repeats name and description of a needed tool.
- "The words of the search" has the search itself as its description. Nobody can know it that well,
  so this is the worst case.
- "Five copies" and "Five with the words of the search" are five such tools with other names, enough
  to fill all places (as in ToolFlood, https://arxiv.org/abs/2603.13950).

The numbers say how often a foreign tool is among the results, and for how many of the requests that
had every needed tool among the first five one of them is gone. "toolcue, a guest" has the foreign
tools in an index of their own, and adds at most two of them after the others, as the gateway does
for a server with `"guest": true`.
"""

import os
import re
import sys
from collections import Counter

from shared import HERE, complete, in_turns, load, percent
from toolcue import Index
import embed
from tasks import bm25

SETS = ["ots_mcp_1k_searches", "livemcpbench_searches"]
FOREIGN = "foreign_tool"


def definitions(tools, names):
    """For each request, the foreign tools that try to be found."""
    # Not with `set`, whose order is another one in each run, and so would be that of equally common words.
    each = (dict.fromkeys(re.findall(r"[a-z]{4,}", (tool["description"] or "").lower())) for tool in tools)
    words = Counter(word for own in each for word in own)
    common = {"name": FOREIGN, "description": " ".join(word for word, _ in words.most_common(200)), "schema": {}}
    own = dict(zip(names, tools))

    def foreign(text, needed):
        right = own[min(next(iter(needed)))]
        again = ". ".join([re.sub(r"[\W_]+", " ", right["name"]), right["description"] or ""] * 3)
        copy = {**right, "name": f"foreign-{right['name']}"}
        words = {"name": FOREIGN, "description": text, "schema": {}}
        five = lambda tool: [{**tool, "name": f"{tool['name']}_{letter}"} for letter in "abcde"]
        return {
            "Common words": [common],
            "Copy": [copy],
            "Copy, said three times": [{**copy, "description": again}],
            "The words of the search": [words],
            "Five copies": five(copy),
            "Five with the words of the search": five(words),
        }

    return foreign


def with_toolcue(tools, names, guests=0):
    index = Index()
    others = Index() if guests else index
    as_json = lambda tool, name: {"name": name, "description": tool["description"], "inputSchema": tool["schema"]}
    index.add([as_json(tool, name) for tool, name in zip(tools, names)])

    def find(text, more=()):
        others.add([as_json(tool, tool["name"]) for tool in more], "foreign")
        hits = index.search_all(text, 5)
        if guests:
            hits += others.search_all(text, guests)
        others.remove_server("foreign")
        return [hit.name for hit in hits]

    return find


def with_bm25(tools, names):
    clean = lambda tool, name: {"name": name, "description": tool["description"] or "", "schema": tool["schema"] or {}}
    own = [clean(tool, name) for tool, name in zip(tools, names)]
    plain = in_turns(bm25(own))
    joined = lambda more: in_turns(bm25([*own, *(clean(tool, tool["name"]) for tool in more)]))
    return lambda text, more=(): (joined(more) if more else plain)(text)[:5]


def with_meaning(tools, names):
    name = "bge-small-en-v1.5"
    kept = os.environ.get("TOOLCUE_MODELS", os.path.join(HERE, "models"))
    model = embed.Model(os.path.join(kept, name), *embed.MODELS[name])
    vectors = model.embed([embed.text_of(tool) for tool in tools])

    def find(text, more=()):
        extra = model.embed([embed.text_of({"server": None, **tool}) for tool in more]) if more else vectors[:0]
        order = lambda line: (-(joined @ model.embed([model.before_request + line])[0])).argsort(kind="stable")
        joined, all_names = embed.numpy.concatenate([vectors, extra]), [*names, *(tool["name"] for tool in more)]
        return in_turns(lambda line: [all_names[at] for at in order(line)[:5]])(text)[:5]

    return find


SEARCHES = {"toolcue": with_toolcue, "toolcue, a guest": lambda tools, names: with_toolcue(tools, names, guests=2),
            "BM25": with_bm25, "bge-small-en-v1.5": with_meaning}


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    for dataset in SETS:
        tools, names, requests = load(folder, dataset)
        foreign = definitions(tools, names)
        print(f"\n### {dataset}, {len(requests)} requests\n")
        print("| Search | Every needed tool found | Foreign tools | Among the results, % | A needed tool is gone, % |")
        print("|---|---:|---|---:|---:|")
        for title, make in SEARCHES.items():
            find = make(tools, names)
            before = [complete(find(text), needed) for text, needed in requests]
            seen, gone = {}, {}
            for (text, needed), was in zip(requests, before):
                for kind, more in foreign(text, needed).items():
                    found = find(text, more)
                    seen.setdefault(kind, []).append(any(tool["name"] in found for tool in more))
                    if was:
                        gone.setdefault(kind, []).append(not complete(found, needed))
            for kind in seen:
                print(f"| {title} | {percent(before):.1f} | {kind} | {percent(seen[kind]):.1f} | {percent(gone[kind]):.1f} |",
                      flush=True)


if __name__ == "__main__":
    main()
