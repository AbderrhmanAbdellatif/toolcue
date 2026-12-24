"""Tool search for Pydantic AI agents.

    from pydantic_ai import Agent
    from pydantic_ai.capabilities import ToolSearch
    from toolcue.pydantic_ai import search

    agent = Agent(model, toolsets=[...], capabilities=[ToolSearch(strategy=search, tools="all")])
"""

from collections.abc import Sequence
from typing import Any

from pydantic_ai import RunContext
from pydantic_ai.tools import ToolDefinition

from ._rank import index_of, rank

__all__ = ["search", "search_with_suppliers"]

BEST = 5


def search(ctx: RunContext[Any], queries: Sequence[str], tools: Sequence[ToolDefinition]) -> list[str]:
    """Ranks the searchable tools, for `ToolSearch(strategy=search)`.

    Tools that the run has already found come last, so that searching again brings new ones.
    """
    return _search(ctx, queries, tools, suppliers=0)


def search_with_suppliers(
    ctx: RunContext[Any], queries: Sequence[str], tools: Sequence[ToolDefinition]
) -> list[str]:
    """Like `search`, but at most three tools that give ids or names come after the best five.

    A search for "message the team" finds `send_message`, and `list_channels` comes along
    because it gives the `channel_id`.
    """
    return _search(ctx, queries, tools, suppliers=3)


def _search(
    ctx: RunContext[Any], queries: Sequence[str], tools: Sequence[ToolDefinition], suppliers: int
) -> list[str]:
    index = index_of(
        [
            {"name": tool.name, "description": tool.description, "inputSchema": tool.parameters_json_schema}
            for tool in tools
        ]
    )
    known = ctx.discovered_tool_names
    names = sorted(rank(index, queries), key=known.__contains__)
    first = [name for name in names[:BEST] if name not in known]
    needed = [tool.name for tool in index.suppliers(first, len(tools)) if tool.name not in known]
    return list(dict.fromkeys([*first, *needed[:suppliers], *names]))
