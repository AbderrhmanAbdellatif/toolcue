"""Tool search for LiveKit Agents.

    from livekit.agents import Agent
    from livekit.agents.beta.toolsets import ToolSearchToolset
    from toolcue import HOW_TO_SEARCH
    from toolcue.livekit import ToolcueSearchStrategy

    search = ToolSearchToolset(
        id="search", tools=[...], search_strategy=ToolcueSearchStrategy(), query_description=HOW_TO_SEARCH
    )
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
    """Ranks tools for `ToolSearchToolset` and `ToolProxyToolset`, in place of `BM25SearchStrategy`.

    `suppliers` is how many tools to add to those found when they give ids that these
    need, as `list_channels` does for `send_message`.
    """

    def __init__(self, *, suppliers: int = 0) -> None:
        self._suppliers = suppliers
        self._items: list[SearchItem] = []

    def build_index(self, items: list[SearchItem]) -> None:
        definitions = [_definition(item) for item in items]
        self._items = items
        self._by_name = {(found["server"], found["name"]): item for found, item in zip(definitions, items)}
        self._index = index_of(definitions)

    def search(self, query: str, items: list[SearchItem], max_results: int) -> list[SearchItem]:
        """The tools that fit the query, at most `max_results`, best first, and then their suppliers."""
        if items is not self._items:  # The strategy serves more than one toolset.
            self.build_index(items)
        hits = self._index.search_all(query, max_results)
        found = [*hits, *self._index.suppliers(hits, self._suppliers)]
        return [self._by_name[tool.server, tool.name] for tool in found]

    def cleanup(self) -> None:
        self.build_index([])
