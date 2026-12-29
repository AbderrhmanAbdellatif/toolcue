"""The same requests in seven languages, for tools that are described in English.

    pip install toolcue onnxruntime "tokenizers>=1"
    python3 benchmark/prepare.py
    python3 benchmark/translated.py                                         (the requests as they are)
    python3 benchmark/translated.py http://127.0.0.1:11434/v1 qwen3:0.6b    (and the searches of a model)

`translated.json` has 39 requests of the live part of BFCL, drawn by lot, and their translations. The
catalog is made of all functions of BFCL. A request counts if the function that it needs is among the
first five. With the address of a model, the model gets the search tool of toolcue and writes the
search itself. For the address, `--more` and the kept answers, see `tasks.py`.
"""

import argparse
import json
import os

import embed
from shared import HERE, percent, table
from tasks import FINDER, SYSTEM, Model, bm25, calls_of, chance, tasks_of
from toolcue import Index


def written(model, text):
    """The search that a model writes for a request, or nothing if it does not search."""
    messages = [{"role": "system", "content": f"{SYSTEM} First find the tool with search_tools."},
                {"role": "user", "content": text}]
    for _, name, arguments in calls_of(model.ask(messages, [FINDER])["message"]):
        if name == FINDER["name"] and isinstance(arguments, dict):
            query = arguments.get("query") or ""
            return query if isinstance(query, str) else "\n".join(map(str, query))
    return ""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("url", nargs="?")
    parser.add_argument("model", nargs="?")
    parser.add_argument("--data", default=os.path.join(HERE, "data"))
    parser.add_argument("--more", type=json.loads, default={})
    parser.add_argument("--keep", default=os.path.join(HERE, "translated-searches.jsonl"))
    asked = parser.parse_args()
    with open(os.path.join(HERE, "translated.json"), encoding="utf-8") as file:
        requests = json.load(file)["requests"]
    languages = [name for name in requests[0] if name not in ("id", "tool")]
    tools, _ = tasks_of(asked.data)
    names = [tool["name"] for tool in tools]
    index = Index()
    index.add([{**tool, "inputSchema": tool["schema"]} for tool in tools])
    kept = os.environ.get("TOOLCUE_MODELS", os.path.join(HERE, "models"))
    own = [{**tool, "server": None} for tool in tools]
    near = {name: embed.Model(os.path.join(kept, name), *embed.MODELS[name]).search(own, names)
            for name in ("bge-small-en-v1.5", "multilingual-e5-small")}
    toolcue = lambda text: [hit.name for hit in index.search_all(text, 5)]
    deep = lambda text: [hit.name for hit in index.search_all(text, embed.DEPTH)]
    ways = {"toolcue": toolcue, "BM25": bm25(tools), **near,
            "toolcue with multilingual-e5-small": embed.fused(deep, near["multilingual-e5-small"])}
    if asked.model:
        model = Model(asked.url, asked.model, asked.more, asked.keep)
        ways[f"toolcue, {asked.model} searches"] = lambda text: toolcue(written(model, text))
        ways["the same, and the request as one more line"] = lambda text: toolcue(f"{written(model, text)}\n{text}")

    found = {name: {language: [one["tool"] in find(one[language])[:5] for one in requests] for language in languages}
             for name, find in ways.items()}
    title = f"The function that a request needs is in the first 5 of {len(tools):,}, % of {len(requests)} requests"
    table(title, languages, {name: [percent(row[language]) for language in languages] for name, row in found.items()})
    print("\nAgainst the same requests in English: found only there, only in the other language, chance (McNemar)\n")
    for name, row in found.items():
        for language in languages[1:]:
            pairs = list(zip(row["English"], row[language]))
            only = pairs.count((True, False)), pairs.count((False, True))
            print(f"- {name}, {language}: {only[0]} and {only[1]}, p = {chance(*only):.3f}")


if __name__ == "__main__":
    main()
