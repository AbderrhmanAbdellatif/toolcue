"""Tool search for Pydantic AI agents.

    from pydantic_ai import Agent
    from pydantic_ai.capabilities import ToolSearch
    from toolcue import HOW_TO_SEARCH
    from toolcue.pydantic_ai import search

    tools = ToolSearch(strategy=search, tools="all", parameter_description=HOW_TO_SEARCH)
    agent = Agent(model, toolsets=[...], capabilities=[tools])
"""

from collections.abc import Sequence
from typing import Any

from pydantic_ai import RunContext
from pydantic_ai.tools import ToolDefinition

from ._rank import Learner

__all__ = ["ToolcueSearch", "search", "search_with_suppliers"]

BEST = 5
DEPTH = 100


class ToolcueSearch(Learner):
    """A `strategy` for `ToolSearch` that can learn.

    Give `learn` what `toolcue.lessons` finds in the messages of a run, and later searches
    get better:

        search = ToolcueSearch()
        agent = Agent(model, toolsets=[...], capabilities=[ToolSearch(strategy=search, tools="all")])

        result = agent.run_sync("Lunch with Anna at noon")
        for request, name in lessons(result.new_messages(), search="search_tools"):
            search.learn(request, name)

    `suppliers` is how many tools that give ids or names come after the best five, as
    `list_channels` does for `send_message`. Tools that the run has already found come last,
    so that searching again brings new ones.
    """

    def __init__(self, *, suppliers: int = 0) -> None:
        super().__init__()
        self._suppliers = suppliers

    def __call__(self, ctx: RunContext[Any], queries: Sequence[str], tools: Sequence[ToolDefinition]) -> list[str]:
        marks = [(tool.name, tool.description, tool.parameters_json_schema) for tool in tools]
        names_of = ("name", "description", "inputSchema")
        index = self._index_of(marks, lambda: [dict(zip(names_of, mark)) for mark in marks]).index
        known = ctx.discovered_tool_names
        names = [hit.name for hit in index.search_all(queries, DEPTH)]
        names.sort(key=known.__contains__)
        first = [name for name in names[:BEST] if name not in known]
        needed = [tool.name for tool in index.suppliers(first, len(tools)) if tool.name not in known]
        return list(dict.fromkeys([*first, *needed[: self._suppliers], *names]))


_plain = ToolcueSearch()
_with_suppliers = ToolcueSearch(suppliers=3)


def search(ctx: RunContext[Any], queries: Sequence[str], tools: Sequence[ToolDefinition]) -> list[str]:
    """Ranks the searchable tools, for `ToolSearch(strategy=search)`.

    Tools that the run has already found come last, so that searching again brings new ones.
    """
    return _plain(ctx, queries, tools)


def search_with_suppliers(
    ctx: RunContext[Any], queries: Sequence[str], tools: Sequence[ToolDefinition]
) -> list[str]:
    """Like `search`, but at most three tools that give ids or names come after the best five.

    A search for "message the team" finds `send_message`, and `list_channels` comes along
    because it gives the `channel_id`.
    """
    return _with_suppliers(ctx, queries, tools)
