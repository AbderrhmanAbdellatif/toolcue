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

from ._rank import Kept, Learner

__all__ = ["ToolcueSearchStrategy"]


def _definition(item: SearchItem) -> dict[str, Any]:
    return {
        "name": item.name,
        "server": item.source.id if isinstance(item.source, Toolset) else "",
        "description": item.description,
        "inputSchema": {"properties": {name: {"description": text} for name, text in item.parameters.items()}},
    }


class ToolcueSearchStrategy(Learner):
    """Ranks tools for `ToolSearchToolset` and `ToolProxyToolset`, in place of `BM25SearchStrategy`.

    `suppliers` is how many tools to add to those found when they give ids that these
    need, as `list_channels` does for `send_message`.

    To make later searches better, give `learn` what `toolcue.lessons` finds in the items of
    a session, `session.history.items`.
    """

    def __init__(self, *, suppliers: int = 0) -> None:
        super().__init__()
        self._suppliers = suppliers

    def build_index(self, items: list[SearchItem]) -> None:
        self._kept(items)  # Now, and not when the first search waits for it.

    def search(self, query: str, items: list[SearchItem], max_results: int) -> list[SearchItem]:
        """The tools that fit the query, at most `max_results`, best first, and then their suppliers."""
        kept = self._kept(items)
        hits = kept.index.search_all(query, max_results)
        found = [*hits, *kept.index.suppliers(hits, self._suppliers)]
        return [items[kept.places[tool.server, tool.name]] for tool in found]

    def cleanup(self) -> None:
        pass

    def _kept(self, items: list[SearchItem]) -> Kept:
        marks = [(item.name, item.description, item.parameters, item.source) for item in items]
        return self._index_of(marks, lambda: [_definition(item) for item in items])
