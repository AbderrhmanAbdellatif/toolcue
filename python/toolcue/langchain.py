"""Tool search for LangChain agents.

    from langchain.agents import create_agent
    from langchain.agents.middleware import ToolSearchMiddleware
    from toolcue import HOW_TO_SEARCH
    from toolcue.langchain import ToolcueToolRetriever

    search = ToolSearchMiddleware(
        retriever=ToolcueToolRetriever(),
        searchable_tools=tools,
        search_tool_description=f"Finds more tools and loads them for your next turn. {HOW_TO_SEARCH}",
    )
    agent = create_agent(model, tools, middleware=[search])
"""

from collections.abc import Sequence
from typing import Any

from langchain.agents.middleware.tool_search import SearchHit
from langchain.tools import BaseTool, ToolRuntime
from langchain_core.utils.function_calling import convert_to_openai_function

from ._rank import Learner

__all__ = ["ToolcueToolRetriever"]


def _server(tool: BaseTool) -> str:
    """The MCP server of the tool, as `langchain.mcp` writes it in the metadata."""
    mcp = (tool.metadata or {}).get("mcp")
    server = mcp.get("server") if isinstance(mcp, dict) else None
    name = server.get("name") if isinstance(server, dict) else server
    return name if isinstance(name, str) else ""


def _definition(tool: BaseTool) -> dict[str, Any]:
    if isinstance(tool.args_schema, dict):
        # A server can send any schema, and the conversion below fails for some of them.
        function = {"name": tool.name, "description": tool.description, "parameters": tool.args_schema}
    else:
        function = convert_to_openai_function(tool)
    return {**function, "server": _server(tool)}


class ToolcueToolRetriever(Learner):
    """Ranks tools for `ToolSearchMiddleware`, in place of its `BM25ToolRetriever`.

    `suppliers` is how many tools to add to the `k` best when they give ids or names
    that these need, as `list_channels` does for `send_message`.

    To make later searches better, give `learn` what `toolcue.lessons` finds in the
    messages of a run.
    """

    def __init__(self, *, k: int = 5, suppliers: int = 0) -> None:
        super().__init__()
        self.k = k
        self.suppliers = suppliers

    def retrieve(self, query: str, tools: Sequence[BaseTool], runtime: ToolRuntime) -> list[SearchHit]:
        """The tools that fit the query, best first, and then their suppliers."""
        marks = [(tool.name, tool.description, tool.args_schema, _server(tool)) for tool in tools]
        kept = self._index_of(marks, lambda: [_definition(tool) for tool in tools])
        found = lambda tool: tools[kept.places[tool.server, tool.name]]
        hits = kept.index.search_all(query, self.k)
        return [SearchHit(found(hit), hit.score) for hit in hits] + [
            SearchHit(found(tool)) for tool in kept.index.suppliers(hits, self.suppliers)
        ]
