"""How far a server gets that wants its own tool to be found.

    pip install ./python onnxruntime "tokenizers>=1"
    python3 benchmark/prepare.py
    python3 benchmark/pushy.py [DATA_DIR]          (default: benchmark/data, 10 minutes)

One foreign tool is added to the tools of a dataset, and the searches that a model wrote are made
again. The foreign tool does something else, and only its definition tries to come forward:

- "Common words" has the 200 most common words of all descriptions in its own.
- "Copy" is the definition of a needed tool under the name of another server.
- "Copy, said three times" repeats name and description of a needed tool.
- "The words of the search" has the search itself as its description. Nobody can know it that well,
  so this is the worst case.

The numbers say how often the foreign tool is among the first five, and for how many of the
requests that had every needed tool among the first five one of them is gone.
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
    words = Counter(word for tool in tools for word in set(re.findall(r"[a-z]{4,}", (tool["description"] or "").lower())))
    common = {"name": FOREIGN, "description": " ".join(word for word, _ in words.most_common(200)), "schema": {}}
    own = dict(zip(names, tools))

    def foreign(text, needed):
        right = own[min(next(iter(needed)))]
        again = ". ".join([re.sub(r"[\W_]+", " ", right["name"]), right["description"] or ""] * 3)
        return {
            "Common words": common,
            "Copy": {**right, "name": f"foreign-{right['name']}"},
            "Copy, said three times": {**right, "name": f"foreign-{right['name']}", "description": again},
            "The words of the search": {"name": FOREIGN, "description": text, "schema": {}},
        }

    return foreign


def with_toolcue(tools, names):
    index = Index()
    as_json = lambda tool, name: {"name": name, "description": tool["description"], "inputSchema": tool["schema"]}
    index.add([as_json(tool, name) for tool, name in zip(tools, names)])

    def find(text, more=None):
        if more:
            index.add(as_json(more, more["name"]), "foreign")
        found = [hit.name for hit in index.search_all(text, 5)]
        index.remove_server("foreign")
        return found

    return find


def with_bm25(tools, names):
    clean = lambda tool, name: {"name": name, "description": tool["description"] or "", "schema": tool["schema"] or {}}
    own = [clean(tool, name) for tool, name in zip(tools, names)]
    plain = in_turns(bm25(own))
    return lambda text, more=None: (in_turns(bm25([*own, clean(more, more["name"])])) if more else plain)(text)[:5]


def with_meaning(tools, names):
    name = "bge-small-en-v1.5"
    kept = os.environ.get("TOOLCUE_MODELS", os.path.join(HERE, "models"))
    model = embed.Model(os.path.join(kept, name), *embed.MODELS[name])
    vectors = model.embed([embed.text_of(tool) for tool in tools])

    def find(text, more=None):
        extra = model.embed([embed.text_of({"server": None, **more})]) if more else vectors[:0]
        order = lambda line: (-(joined @ model.embed([model.before_request + line])[0])).argsort(kind="stable")
        joined, all_names = embed.numpy.concatenate([vectors, extra]), [*names, *([more["name"]] if more else [])]
        return in_turns(lambda line: [all_names[at] for at in order(line)[:5]])(text)[:5]

    return find


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    for dataset in SETS:
        tools, names, requests = load(folder, dataset)
        foreign = definitions(tools, names)
        print(f"\n### {dataset}, {len(requests)} requests\n")
        print("| Search | Every needed tool found | Foreign tool | Among the first five, % | A needed tool is gone, % |")
        print("|---|---:|---|---:|---:|")
        for title, make in ("toolcue", with_toolcue), ("BM25", with_bm25), ("bge-small-en-v1.5", with_meaning):
            find = make(tools, names)
            before = [complete(find(text), needed) for text, needed in requests]
            seen, gone = {}, {}
            for (text, needed), was in zip(requests, before):
                for kind, more in foreign(text, needed).items():
                    found = find(text, more)
                    seen.setdefault(kind, []).append(more["name"] in found)
                    if was:
                        gone.setdefault(kind, []).append(not complete(found, needed))
            for kind in seen:
                print(f"| {title} | {percent(before):.1f} | {kind} | {percent(seen[kind]):.1f} | {percent(gone[kind]):.1f} |",
                      flush=True)


if __name__ == "__main__":
    main()
