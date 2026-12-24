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

from ._rank import rank

__all__ = ["search"]


def search(ctx: RunContext[Any], queries: Sequence[str], tools: Sequence[ToolDefinition]) -> list[str]:
    """Ranks the searchable tools, for `ToolSearch(strategy=search)`.

    Tools that the run has already found come last, so that searching again brings new ones.
    """
    names = rank(
        queries,
        [
            {"name": tool.name, "description": tool.description, "inputSchema": tool.parameters_json_schema}
            for tool in tools
        ],
    )
    return sorted(names, key=ctx.discovered_tool_names.__contains__)
