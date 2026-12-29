from __future__ import annotations

import json
from collections import deque
from collections.abc import Callable, Iterator, Sequence
from datetime import date, timedelta
from itertools import accumulate, groupby
from os import SEEK_END, PathLike
from pathlib import Path
from threading import Lock
from typing import Any

from ._guard import private
from ._toolcue import Index

# How many indexes are always kept, for agents and users with different tools. More of them are kept
# while they have at most this many tools together, which take about 100 MB. A short list counts like
# one of `SHORT` tools, because looking through thousands of them takes longer than a new index.
KEPT = 8
KEPT_TOOLS = 20_000
SHORT = 100
# How many lessons are kept. An index keeps fewer for each tool.
LESSONS = 10_000

Definition = dict[str, Any]


class Kept:
    """An index of a list of tools, and where each of them stands in the list."""

    def __init__(self, marks: Sequence[Any], definitions: list[Definition]) -> None:
        self.marks = marks
        self.definitions = definitions
        self.index = Index()
        self.places = {(tool.get("server", ""), tool["name"]): at for at, tool in enumerate(definitions)}
        for server, tools in groupby(definitions, lambda tool: tool.get("server", "")):
            _add(self.index, [{key: tool[key] for key in tool if key != "server"} for tool in tools], server)

    def learn(self, request: str, name: str) -> None:
        for server, known in self.places:
            if known == name:
                self.index.learn(request, name, server)


class Shelf:
    """The indexes of the last lists of tools. Making one takes longer than hundreds of searches."""

    def __init__(self) -> None:
        self.kept: list[Kept] = []
        # Where two lists were not the same the last time. The next ones often differ there too.
        self._differ_at = 0

    def find(self, marks: Sequence[Any], define: Callable[[], list[Definition]]) -> tuple[Kept, bool]:
        """The index of these tools, and whether it is new.

        `marks` are what the definitions are made of. To compare them with those of the last
        search is much faster than to read all definitions again.
        """
        kept = self._take(marks, lambda kept: kept.marks)
        if kept is None:
            # Some frameworks make new objects for every step, and the definitions are the same.
            definitions = define()
            kept = self._take(definitions, lambda kept: kept.definitions)
            if kept is None:
                kept = Kept(_copy(marks), _copy(definitions))
                self.kept.insert(0, kept)
                self._drop_the_oldest()
                return kept, True
            kept.marks = _copy(marks)
        return kept, False

    def _drop_the_oldest(self) -> None:
        for at, tools in enumerate(accumulate(max(len(kept.definitions), SHORT) for kept in self.kept)):
            if at >= KEPT and tools > KEPT_TOOLS:
                del self.kept[at:]
                return

    def _take(self, tools: Sequence[Any], of: Callable[[Kept], Sequence[Any]]) -> Kept | None:
        for at, kept in enumerate(self.kept):
            if self._is_same(of(kept), tools):
                self.kept.insert(0, self.kept.pop(at))
                return kept
        return None

    def _is_same(self, one: Sequence[Any], other: Sequence[Any]) -> bool:
        at = self._differ_at
        if len(one) != len(other) or (at < len(one) and one[at] != other[at]):
            return False
        if one == other:
            return True
        self._differ_at = next((at for at, tools in enumerate(zip(one, other)) if tools[0] != tools[1]), 0)
        return False


_shared = Shelf()
_lock = Lock()


def index_of(marks: Sequence[Any], define: Callable[[], list[Definition]]) -> Kept:
    """An index of tools for every integration that has learned nothing, see `Shelf.find`.

    The definitions name their `server`, if they have one. A value that JSON does not have, such
    as a date or infinity, becomes a string.
    """
    with _lock:
        return _shared.find(marks, define)[0]


class Learner:
    """What an integration learned, and indexes of its own that know it."""

    def __init__(self) -> None:
        self._lessons: deque[tuple[str, str]] = deque(maxlen=LESSONS)
        self._shelf = Shelf()
        self._lock = Lock()
        self._file: Path | None = None

    def learn(self, request: str, name: str) -> None:
        """Learns that the tool of this name answered a request, for the searches to come.

        See `Index.learn`. `toolcue.lessons` finds the requests and names in a finished chat.
        """
        with self._lock:
            self._learn(request, name)
            if self._file:
                write_lesson(self._file, request, name)

    def keep(self, file: str | PathLike[str]) -> None:
        """Learns what a file holds, and adds to it what is learned from now on.

        The file has a line of JSON for each lesson, with the request and the name of the tool.
        So people can read it, correct it and share it.
        """
        with self._lock:
            self._file = Path(file)
            for request, name, _ in read_lessons(self._file):
                self._learn(request, name)

    def _learn(self, request: str, name: str) -> None:
        self._lessons.append((request, name))
        for kept in self._shelf.kept:
            kept.learn(request, name)

    def _index_of(self, marks: Sequence[Any], define: Callable[[], list[Definition]]) -> Kept:
        """Like `index_of`, with what was learned."""
        if not self._lessons:
            return index_of(marks, define)
        with self._lock:
            kept, is_new = self._shelf.find(marks, define)
            if is_new:
                for request, name in self._lessons:
                    kept.learn(request, name)
            return kept


def read_lessons(file: Path) -> Iterator[tuple[str, str, str]]:
    """The last lessons of a file, each with its request, name and server. Leaves out what is no lesson."""
    if not file.exists():
        return
    with file.open(encoding="utf-8") as lines:
        for line in deque(lines, LESSONS):
            try:
                lesson = json.loads(line)
                yield str(lesson["request"]), str(lesson["name"]), str(lesson.get("server", ""))
            except (ValueError, TypeError, KeyError, AttributeError):  # such as a line that was cut
                pass


def write_lesson(file: Path, request: str, name: str, server: str = "") -> None:
    lesson = {"request": request, **({"server": server} if server else {}), "name": name}
    line = json.dumps({**lesson, "day": date.today().isoformat()}, ensure_ascii=False).encode() + b"\n"
    with private(file) as lines:
        if end := lines.seek(0, SEEK_END):
            lines.seek(end - 1)
            if lines.read(1) != b"\n":  # such as after somebody has edited the file
                line = b"\n" + line
        lines.write(line)


def forget_lessons(file: Path, days: int) -> None:
    """Takes out of the file what was learned longer ago, or before lessons had a day."""
    if not file.exists():
        return
    first = (date.today() - timedelta(days=days)).isoformat()

    def is_new(line: bytes) -> bool:
        try:
            return str(json.loads(line)["day"]) >= first
        except (ValueError, TypeError, KeyError):
            return False

    with file.open("rb") as lines:
        kept = b"".join(line for line in lines if is_new(line))
    new = file.with_name(file.name + ".new")
    with private(new) as lines:
        lines.truncate(0)
        lines.write(kept)
    new.replace(file)


def _copy(value: Any) -> Any:
    """A copy, so that a change inside of a schema makes a difference."""
    if isinstance(value, dict):
        return {key: _copy(inner) for key, inner in value.items()}
    if isinstance(value, list):
        return [_copy(inner) for inner in value]
    if isinstance(value, tuple):
        return tuple(_copy(inner) for inner in value)
    return value


def _add(index: Index, tools: list[Definition], server: str) -> None:
    try:
        index.add(tools, server)
    except (TypeError, ValueError):
        index.add(json.loads(json.dumps(tools, default=str), parse_constant=str), server)
