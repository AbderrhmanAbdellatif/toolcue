"""Tool search for FastMCP servers.

    from fastmcp import FastMCP
    from toolcue.fastmcp import ToolcueSearchTransform

    mcp = FastMCP("Server", transforms=[ToolcueSearchTransform()])
"""

from collections.abc import Sequence
from typing import Any

from fastmcp.server.transforms.search import BM25SearchTransform
from fastmcp.tools import Tool

from ._rank import Learner, rank

__all__ = ["ToolcueSearchTransform"]


class ToolcueSearchTransform(BM25SearchTransform):
    """`BM25SearchTransform` with the ranking of toolcue. Takes the same arguments.

    `suppliers` is how many tools to show besides `max_results`, when they give ids
    or names that the found tools need, as `list_channels` does for `send_message`.

    A server does not see which search led to which call, because MCP requests do not
    say what they belong to. If yours knows, tell `learn`.
    """

    def __init__(self, *, suppliers: int = 0, **arguments: Any) -> None:
        super().__init__(**arguments)
        self._suppliers = suppliers
        self._learner = Learner()

    def learn(self, request: str, name: str) -> None:
        """Learns that the tool of this name answered a request, for the searches of all clients."""
        self._learner.learn(request, name)

    async def _search(self, tools: Sequence[Tool], query: str) -> Sequence[Tool]:
        index = self._learner._index_of(
            [
                {
                    "name": tool.name,
                    "title": tool.title,
                    "description": tool.description,
                    "inputSchema": tool.parameters,
                    "outputSchema": tool.output_schema,
                }
                for tool in tools
            ]
        )
        names = rank(index, [query])[: self._max_results]
        names += [tool.name for tool in index.suppliers(names, self._suppliers)]
        by_name = {tool.name: tool for tool in tools}
        return [by_name[name] for name in names]
