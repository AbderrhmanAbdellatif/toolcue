"""What agents search for to find the tools of popular servers, and which of their calls always fail.

Each file in `searches` is for one server.
"""

from __future__ import annotations

import json
import math
import re
from collections.abc import Collection, Mapping
from functools import lru_cache
from pathlib import Path
from typing import Any

# So many equal names are no chance, also if a server shows only some of its tools.
ENOUGH = 5
# A name of one word, such as "search", can belong to any server.
SEVERAL_WORDS = re.compile(r"[\W_]|[a-z][A-Z]")


@lru_cache(maxsize=None)
def _servers() -> dict[str, dict[str, Any]]:
    files = sorted((Path(__file__).parent / "searches").glob("*.json"))
    return {file.stem: json.loads(file.read_text(encoding="utf-8")) for file in files}


def known(name: str, tools: Collection[str]) -> Mapping[str, Any]:
    """The file about a popular server, recognized by its tools, or by its name if these say little."""

    def shared(server: str) -> int:
        searches = _servers()[server]["searches"]
        same = [tool for tool in tools if tool in searches]
        telling = sum(1 for tool in same if SEVERAL_WORDS.search(tool))
        is_it = telling >= min(ENOUGH, math.ceil(len(searches) / 2)) or server in name.lower()
        return len(same) if is_it and 2 * len(same) >= len(tools) else 0

    best = max(_servers(), key=shared, default="")
    return _servers()[best] if best and shared(best) else {}
