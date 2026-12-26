"""Tool search for FastMCP servers.

    from fastmcp import FastMCP
    from toolcue.fastmcp import ToolcueSearchTransform

    mcp = FastMCP("Server", transforms=[ToolcueSearchTransform()])
"""

from __future__ import annotations

from collections.abc import Sequence
from copy import deepcopy
from os import PathLike
from typing import Any

from fastmcp.server.transforms.search import BM25SearchTransform
from fastmcp.tools import Tool

from ._rank import Learner
from ._toolcue import HOW_TO_SEARCH

__all__ = ["ToolcueSearchTransform"]


class ToolcueSearchTransform(BM25SearchTransform):
    """`BM25SearchTransform` with the ranking of toolcue. Takes the same arguments.

    `suppliers` is how many tools to show besides `max_results`, when they give ids
    or names that the found tools need, as `list_channels` does for `send_message`.

    `how_to_search` tells the model how to write its searches. The default asks for English
    words, and for some in the language of the user.

    A server does not see which search led to which call, because MCP requests do not
    say what they belong to. If yours knows, tell `learn`.
    """

    def __init__(self, *, suppliers: int = 0, how_to_search: str = HOW_TO_SEARCH, **arguments: Any) -> None:
        super().__init__(**arguments)
        self._suppliers = suppliers
        self._how_to_search = how_to_search
        self._learner = Learner()

    def learn(self, request: str, name: str) -> None:
        """Learns that the tool of this name answered a request, for the searches of all clients."""
        self._learner.learn(request, name)

    def keep(self, file: str | PathLike[str]) -> None:
        """Learns what a file holds, and adds to it what is learned from now on. See `Learner.keep`."""
        self._learner.keep(file)

    def _make_search_tool(self) -> Tool:
        tool = super()._make_search_tool()
        parameters = deepcopy(tool.parameters)
        parameters["properties"]["query"]["description"] = self._how_to_search
        about = "Finds tools by what they do. Returns their definitions, best first, in the format of list_tools."
        return tool.model_copy(update={"description": about, "parameters": parameters})

    async def _search(self, tools: Sequence[Tool], query: str) -> Sequence[Tool]:
        marks = [(tool.name, tool.title, tool.description, tool.parameters, tool.output_schema) for tool in tools]
        names_of = ("name", "title", "description", "inputSchema", "outputSchema")
        kept = self._learner._index_of(marks, lambda: [dict(zip(names_of, mark)) for mark in marks])
        names = [hit.name for hit in kept.index.search_all(query, self._max_results)]
        names += [tool.name for tool in kept.index.suppliers(names, self._suppliers)]
        return [tools[kept.places["", name]] for name in names]
