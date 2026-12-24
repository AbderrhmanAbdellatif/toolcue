"""Tool search for LiveKit Agents.

    from livekit.agents import Agent
    from livekit.agents.beta.toolsets import ToolSearchToolset
    from toolcue.livekit import ToolcueSearchStrategy

    search = ToolSearchToolset(id="search", tools=[...], search_strategy=ToolcueSearchStrategy())
    agent = Agent(instructions="...", tools=[search])
"""

from typing import Any

from livekit.agents.beta.toolsets.tool_search import SearchItem
from livekit.agents.llm import Toolset

from ._rank import index_of

__all__ = ["ToolcueSearchStrategy"]


def _definition(item: SearchItem) -> dict[str, Any]:
    return {
        "name": item.name,
        "server": item.source.id if isinstance(item.source, Toolset) else "",
        "description": item.description,
        "inputSchema": {"properties": {name: {"description": text} for name, text in item.parameters.items()}},
    }


class ToolcueSearchStrategy:
    """Ranks tools for `ToolSearchToolset` and `ToolProxyToolset`, in place of `BM25SearchStrategy`."""

    def __init__(self) -> None:
        self._items: list[SearchItem] = []

    def build_index(self, items: list[SearchItem]) -> None:
        definitions = [_definition(item) for item in items]
        self._items = items
        self._by_name = {(found["server"], found["name"]): item for found, item in zip(definitions, items)}
        self._index = index_of(definitions)

    def search(self, query: str, items: list[SearchItem], max_results: int) -> list[SearchItem]:
        """The tools that fit the query, at most `max_results`, best first."""
        if items is not self._items:  # The strategy serves more than one toolset.
            self.build_index(items)
        return [self._by_name[hit.server, hit.name] for hit in self._index.search(query, max_results)]

    def cleanup(self) -> None:
        self.build_index([])
