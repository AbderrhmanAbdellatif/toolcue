import json
from collections import OrderedDict, deque
from collections.abc import Sequence
from functools import lru_cache
from threading import Lock
from typing import Any

from ._toolcue import Index

DEPTH = 100
KEPT = 8


def _new(definitions: str) -> tuple[Index, list[tuple[str, str]]]:
    """An index of these tools, and the server and name of each."""
    index, places = Index(), []
    for tool in json.loads(definitions, parse_constant=str):
        places.append((tool.pop("server", ""), tool["name"]))
        index.add(tool, server=places[-1][0])
    return index, places


@lru_cache(maxsize=KEPT)
def _build(definitions: str) -> Index:
    return _new(definitions)[0]


def index_of(tools: list[dict[str, Any]]) -> Index:
    """An index of these tools, by `server` if they name one. It is kept while they stay the same.

    A value that JSON does not have, such as a date or infinity, becomes a string.
    """
    return _build(json.dumps(tools, default=str))


class Learner:
    """What an integration learned, and indexes of its own that know it."""

    def __init__(self) -> None:
        self._lessons: deque[tuple[str, str]] = deque(maxlen=10_000)
        self._indexes: OrderedDict[str, tuple[Index, list[tuple[str, str]]]] = OrderedDict()
        self._lock = Lock()

    def learn(self, request: str, name: str) -> None:
        """Learns that the tool of this name answered a request, for the searches to come.

        See `Index.learn`. `toolcue.lessons` finds the requests and names in a finished chat.
        """
        with self._lock:
            self._lessons.append((request, name))
            for kept in self._indexes.values():
                _teach(kept, request, name)

    def _index_of(self, tools: list[dict[str, Any]]) -> Index:
        """Like `index_of`, with what was learned."""
        if not self._lessons:
            return index_of(tools)
        definitions = json.dumps(tools, default=str)
        with self._lock:
            kept = self._indexes.pop(definitions, None)
            if kept is None:
                kept = _new(definitions)
                for request, name in self._lessons:
                    _teach(kept, request, name)
            self._indexes[definitions] = kept
            if len(self._indexes) > KEPT:
                self._indexes.popitem(last=False)
            return kept[0]


def _teach(kept: tuple[Index, list[tuple[str, str]]], request: str, name: str) -> None:
    index, places = kept
    for server, known in places:
        if known == name:
            index.learn(request, name, server)


def rank(index: Index, queries: Sequence[str]) -> list[str]:
    """The names of the tools that fit, best first.

    Several queries can be words for one need or different needs. Each of them and
    all of them together rank the tools, and high places in these lists add up.
    """
    places: dict[str, float] = {}
    for query in dict.fromkeys([" ".join(queries), *queries]):
        for place, hit in enumerate(index.search(query, DEPTH)):
            places[hit.name] = places.get(hit.name, 0.0) + hit.exact + 1 / (place + 6)
    return sorted(places, key=places.__getitem__, reverse=True)
