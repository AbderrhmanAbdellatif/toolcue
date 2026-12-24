"""Tool search for FastMCP servers.

    from fastmcp import FastMCP
    from toolcue.fastmcp import ToolcueSearchTransform

    mcp = FastMCP("Server", transforms=[ToolcueSearchTransform()])
"""

from collections.abc import Sequence

from fastmcp.server.transforms.search import BM25SearchTransform
from fastmcp.tools import Tool

from ._rank import rank

__all__ = ["ToolcueSearchTransform"]


class ToolcueSearchTransform(BM25SearchTransform):
    """`BM25SearchTransform` with the ranking of toolcue. Takes the same arguments."""

    async def _search(self, tools: Sequence[Tool], query: str) -> Sequence[Tool]:
        names = rank(
            [query],
            [
                {
                    "name": tool.name,
                    "title": tool.title,
                    "description": tool.description,
                    "inputSchema": tool.parameters,
                }
                for tool in tools
            ],
        )
        by_name = {tool.name: tool for tool in tools}
        return [by_name[name] for name in names[: self._max_results]]
