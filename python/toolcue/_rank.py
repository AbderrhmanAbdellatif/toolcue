import json
from collections.abc import Sequence
from functools import lru_cache
from typing import Any

from ._toolcue import Index

DEPTH = 100


@lru_cache(maxsize=8)
def _index(definitions: str) -> Index:
    index = Index()
    index.add(json.loads(definitions))
    return index


def rank(queries: Sequence[str], tools: list[dict[str, Any]]) -> list[str]:
    """The names of the tools that fit, best first.

    Several queries can be words for one need or different needs. Each of them and
    all of them together rank the tools, and high places in these lists add up.
    """
    index = _index(json.dumps(tools))
    places: dict[str, float] = {}
    for query in dict.fromkeys([" ".join(queries), *queries]):
        for place, hit in enumerate(index.search(query, DEPTH)):
            places[hit.name] = places.get(hit.name, 0.0) + hit.exact + 1 / (place + 6)
    return sorted(places, key=places.__getitem__, reverse=True)
