"""Tool search for LangChain agents.

    from langchain.agents import create_agent
    from langchain.agents.middleware import ToolSearchMiddleware
    from toolcue.langchain import ToolcueToolRetriever

    search = ToolSearchMiddleware(retriever=ToolcueToolRetriever(), searchable_tools=tools)
    agent = create_agent(model, tools, middleware=[search])
"""

from collections.abc import Sequence
from typing import Any

from langchain.agents.middleware.tool_search import SearchHit
from langchain.tools import BaseTool, ToolRuntime
from langchain_core.utils.function_calling import convert_to_openai_function

from ._rank import index_of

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


class ToolcueToolRetriever:
    """Ranks tools for `ToolSearchMiddleware`, in place of its `BM25ToolRetriever`."""

    def __init__(self, *, k: int = 5) -> None:
        self.k = k

    def retrieve(self, query: str, tools: Sequence[BaseTool], runtime: ToolRuntime) -> list[SearchHit]:
        """The tools that fit the query, at most `k`, best first."""
        definitions = [_definition(tool) for tool in tools]
        by_name = {(found["server"], found["name"]): tool for found, tool in zip(definitions, tools)}
        hits = index_of(definitions).search(query, self.k)
        return [SearchHit(by_name[hit.server, hit.name], hit.score) for hit in hits]
