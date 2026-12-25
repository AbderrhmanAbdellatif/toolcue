"""What matters in a word search? A plain BM25, with one part changed at a time.

    python3 parts.py [DATA_DIR ...]      (needs numpy. One folder for each model that wrote searches)

The searches of the projects differ in many parts at once, so their results do not say which
part counts. This one is not `toolcue` and none of theirs, but the textbook rule with its usual
settings, k1 = 1.2 and b = 0.75, over name, description and the names of the parameters.
"""

import math
import re
import sys
from collections import Counter

import numpy

from shared import HERE, WRITTEN, complete, in_turns, load, read, table

DRAWS = 10_000


def split(text, whole=False):
    """`GitHub_v2` is git, hub, v, 2. With `whole` it is also github."""
    for word in re.findall(r"[^\W_]+", text):
        parts = re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+|[^\W\d_a-zA-Z]+", word) or [word]
        yield from (part.lower() for part in parts)
        if whole and len(parts) > 1:
            yield word.lower()


def singular(word):
    return word[:-1] if len(word) > 3 and word.endswith("s") and not word.endswith("ss") else word


SPLIT = {
    "parts": split,
    "parts and whole": lambda text: split(text, whole=True),
    "at signs": lambda text: (word.lower() for word in re.findall(r"[^\W_]+", text)),
    "at spaces": lambda text: (word.lower() for word in re.findall(r"\w+", text)),
}
BASE = {"split": "parts", "form": singular, "rarity": True, "k1": 1.2, "name": 1, "description": True,
        "parameters": "names", "least": 0, "turns": True}
CHANGES = {
    "The textbook rule": {},
    "Only tools that have 60% of the words": {"least": 0.6},
    "Only names, without descriptions": {"description": False},
    "Every word counts the same, however common it is": {"rarity": False},
    "Repeated words count once, and length does not matter": {"k1": 0},
    "`create_event` stays one word": {"split": "at spaces"},
    "Singular and plural are different words": {"form": str},
    "Without the names of the parameters": {"parameters": None},
    "All lines are one search": {"turns": False},
    "`createEvent` stays one word": {"split": "at signs"},
    "`GitHub` is git, hub and github": {"split": "parts and whole"},
    "With the descriptions of the parameters": {"parameters": "all"},
    "Words of the name count three times": {"name": 3},
    "The last three together": {"split": "parts and whole", "parameters": "all", "name": 3},
}


def bm25(tools, names, how):
    def words(text):
        return [how["form"](word) for word in SPLIT[how["split"]](text or "")]

    texts = []
    for tool in tools:
        text = words(f"{tool['server']} {tool['name']}") * how["name"]
        if how["description"]:
            text += words(tool["description"])
        for name, about in ((tool["schema"] or {}).get("properties") or {}).items() if how["parameters"] else ():
            text += words(name)
            if how["parameters"] == "all" and isinstance(about, dict):
                text += words(str(about.get("description") or ""))
        texts.append(Counter(text))
    lengths = [sum(text.values()) for text in texts]
    mean = sum(lengths) / len(lengths)
    where = {}
    for at, text in enumerate(texts):
        for word, times in text.items():
            where.setdefault(word, []).append((at, times))

    def find(query):
        asked = set(words(query))
        scores, seen = Counter(), Counter()
        for word in asked:
            having = where.get(word, ())
            rarity = math.log(1 + (len(texts) - len(having) + 0.5) / (len(having) + 0.5)) if how["rarity"] else 1
            for at, times in having:
                length = 0.25 + 0.75 * lengths[at] / mean
                scores[at] += rarity * times * (how["k1"] + 1) / (times + how["k1"] * length)
                seen[at] += 1
        found = [at for at in scores if seen[at] >= how["least"] * len(asked)]
        return [names[at] for at in sorted(found, key=lambda at: (-scores[at], names[at]))[:50]]

    return in_turns(find) if how["turns"] else find


def main():
    folders = sys.argv[1:] or [f"{HERE}/data"]
    random = numpy.random.default_rng(0)
    before, after, drawn = ({name: [] for name in CHANGES} for _ in range(3))
    for dataset in WRITTEN:
        loaded = [load(folder, dataset) for folder in folders]
        tools, names, requests = loaded[0]
        plain = [query["request"] for query in read(folders[0], dataset)["queries"]]
        draws = random.integers(0, len(requests), (DRAWS, len(requests)))
        for name, change in CHANGES.items():
            find = bm25(tools, names, {**BASE, **change})
            before[name].append(100 * numpy.mean([complete(find(q), needed) for q, (_, needed) in zip(plain, requests)]))
            hits = 100 * numpy.mean([[complete(find(q), needed) for q, needed in one] for _, _, one in loaded], axis=0)
            after[name].append(hits.mean())
            drawn[name].append(hits[draws].mean(1))
    rows, first = {}, next(iter(CHANGES))
    for name in CHANGES:
        rows[name] = [f"{a:.1f} → {b:.1f}" for a, b in zip(before[name], after[name])]
        rows[name].append(f"{numpy.mean(before[name]):.1f} → {numpy.mean(after[name]):.1f}")
        low, high = numpy.percentile(numpy.mean(drawn[name], 0) - numpy.mean(drawn[first], 0), [2.5, 97.5])
        gap = numpy.mean(after[name]) - numpy.mean(after[first])
        rows[name].append("" if name == first else f"{gap:+.1f} ({low:+.1f} to {high:+.1f})")
    title = "The request itself → what a model searched for: every needed tool in the first 5, % of requests"
    table(title, [*WRITTEN, "Mean", "Difference of the last ones"], rows)


if __name__ == "__main__":
    main()
