"""Tool search for the Agent Development Kit (ADK) of Google.

    from google.adk.agents import Agent
    from toolcue.google_adk import ToolSearchToolset

    agent = Agent(name="assistant", model="gemini-3-flash", tools=[ToolSearchToolset(tools)])
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import Any, Union

from google.adk.agents.readonly_context import ReadonlyContext
from google.adk.models import LlmRequest
from google.adk.tools import BaseTool, FunctionTool, ToolContext
from google.adk.tools.base_toolset import BaseToolset
from google.genai import types

from . import HOW_TO_SEARCH
from ._rank import Learner

__all__ = ["ToolSearchToolset"]


class ToolSearchToolset(Learner, BaseToolset):
    """Holds tools back until the model has searched for them.

    The model gets a tool for its searches, and from its next step on the tools that they
    found, for the rest of the session. `tools` takes what the `tools` of an agent takes:
    functions, tools and toolsets, such as `McpToolset`.

    A search loads `limit` tools. `suppliers` is how many to add when they give ids or names
    that these need, as `list_channels` does for `send_message`. `how_to_search` tells the
    model how to search. The default asks for English words, and for some in the language of the user.

    To make later searches better, give `learn` what `toolcue.lessons` finds in the events of
    a session.
    """

    def __init__(
        self,
        tools: Sequence[Union[Callable[..., Any], BaseTool, BaseToolset]],
        *,
        limit: int = 5,
        suppliers: int = 0,
        search_tool_name: str = "search_tools",
        how_to_search: str = HOW_TO_SEARCH,
    ) -> None:
        Learner.__init__(self)
        BaseToolset.__init__(self)
        self._use_invocation_cache = False  # an argument of its own since ADK 2.16
        self.limit = limit
        self.suppliers = suppliers
        self._search = _SearchTool(self, search_tool_name, how_to_search)
        self._sources = [
            tool if isinstance(tool, (BaseTool, BaseToolset)) else FunctionTool(func=tool) for tool in tools
        ]

    async def get_tools(self, readonly_context: ReadonlyContext | None = None) -> list[BaseTool]:
        """The search, and what this session has found."""
        tools = await self._all(readonly_context)
        if readonly_context is None:
            return list(tools.values())
        found = readonly_context.state.get(self._place(readonly_context), {})
        # The tools found last come last, so that a prompt cache keeps what stands before them.
        names = sorted(found, key=lambda name: (found[name], name))
        return [self._search, *(tools[name] for name in names if name in tools)]

    async def process_llm_request(self, *, tool_context: ToolContext, llm_request: LlmRequest) -> None:
        for source in self._sources:
            if isinstance(source, BaseToolset):
                await source.process_llm_request(tool_context=tool_context, llm_request=llm_request)

    async def close(self) -> None:
        for source in self._sources:
            if isinstance(source, BaseToolset):
                await source.close()

    async def _all(self, context: ReadonlyContext | None) -> dict[str, BaseTool]:
        tools = {}
        for source in self._sources:
            own = await source.get_tools_with_prefix(context) if isinstance(source, BaseToolset) else [source]
            for tool in own:
                tools.setdefault(tool.name, tool)
        return tools

    def _place(self, context: ReadonlyContext) -> str:
        """Where the state of a session keeps the names of the found tools, with their order."""
        return f"toolcue:{context.agent_name}:{self._search.name}"

    async def _load(self, query: str, context: ToolContext) -> list[str]:
        """Finds tools that the model does not have yet, and loads them for its next step."""
        tools = await self._all(context)
        place = self._place(context)
        found = context.state.get(place, {})
        marks = [(tool.name, tool.description, tool) for tool in tools.values()]
        index = self._index_of(marks, lambda: [_definition(tool) for tool in tools.values()]).index
        is_new = lambda hit: hit.name not in found
        hits = index.search_all(query, self.limit, is_new)
        needed = index.suppliers(hits, self.suppliers, is_new)
        names = [hit.name for hit in [*hits, *needed]]
        if names:
            # Calls that run at the same time each write a part, and ADK joins the parts of a dictionary.
            context.state[place] = {**context.state.get(place, {}), **{name: len(found) for name in names}}
        return names


class _SearchTool(BaseTool):
    def __init__(self, toolset: ToolSearchToolset, name: str, how_to_search: str) -> None:
        super().__init__(name=name, description="Finds more tools and loads them for your next step.")
        self._toolset = toolset
        self._how_to_search = how_to_search

    def _get_declaration(self) -> types.FunctionDeclaration:
        query = types.Schema(type=types.Type.STRING, description=self._how_to_search)
        parameters = types.Schema(type=types.Type.OBJECT, properties={"query": query}, required=["query"])
        return types.FunctionDeclaration(name=self.name, description=self.description, parameters=parameters)

    async def run_async(self, *, args: dict[str, Any], tool_context: ToolContext) -> dict[str, Any]:
        names = await self._toolset._load(str(args.get("query", "")), tool_context)
        if names:
            return {"loaded": names}
        return {"loaded": [], "note": "No other tool shares a word with this search. Try other words."}


def _definition(tool: BaseTool) -> dict[str, Any]:
    declaration = tool._get_declaration()
    definition = {"name": tool.name, "description": tool.description}
    if declaration is None:  # such as Google Search, which runs inside Gemini
        return definition
    schema = declaration.parameters_json_schema
    if schema is None and declaration.parameters is not None:
        schema = declaration.parameters.model_dump(mode="json", by_alias=True, exclude_none=True)
    return {**definition, "inputSchema": schema, "outputSchema": declaration.response_json_schema}
