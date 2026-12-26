"""Tool search for the OpenAI Agents SDK, with every model.

    from agents import Agent
    from toolcue.openai_agents import ToolSearch

    agent = Agent(name="Assistant", tools=[*ToolSearch(many_tools)])
"""

from __future__ import annotations

import copy
import json
from collections.abc import Iterator, Sequence
from typing import Any

from agents import Agent, FunctionTool, RunContextWrapper
from agents.mcp import ToolFilterContext

from . import HOW_TO_SEARCH
from ._rank import Learner

__all__ = ["ToolSearch"]


class ToolSearch(Learner):
    """Holds tools back until the model has searched for them.

    It is a list for the `tools` of an agent, with a tool for the searches and with the held
    back ones, which the model gets from its next step on when a search has found them. To
    hold back the tools of an MCP server too, give it the `filter`:

        search = ToolSearch(tools)
        github = MCPServerStreamableHttp(params, tool_filter=search.filter)
        agent = Agent(name="Assistant", tools=[*search], mcp_servers=[github])

    A search loads `limit` tools. `suppliers` is how many to add when they give ids or names
    that these need, as `list_channels` does for `send_message`. `how_to_search` tells the
    model how to search. The default asks for English words, and for some in the language of the user.

    To make later searches better, give `learn` what `toolcue.lessons` finds in the messages
    of a run, `result.to_input_list()`.
    """

    def __init__(
        self,
        tools: Sequence[FunctionTool] = (),
        *,
        limit: int = 5,
        suppliers: int = 0,
        search_tool_name: str = "search_tools",
        how_to_search: str = HOW_TO_SEARCH,
    ) -> None:
        super().__init__()
        self.limit = limit
        self.suppliers = suppliers
        self._known: dict[tuple[str, str], Any] = {}
        self._held = [self._hold(tool) for tool in tools]
        query = {"type": "string", "description": how_to_search}
        self._search = FunctionTool(
            name=search_tool_name,
            description="Finds more tools and loads them for your next step.",
            params_json_schema={"type": "object", "properties": {"query": query}, "required": ["query"]},
            on_invoke_tool=self._run,
        )

    def __iter__(self) -> Iterator[FunctionTool]:
        return iter([self._search, *self._held])

    def filter(self, context: ToolFilterContext, tool: Any) -> bool:
        """Whether a run has found this tool of an MCP server."""
        self._known[context.server_name, tool.name] = tool
        return self._is_loaded(tool.name, context.run_context)

    def _hold(self, tool: FunctionTool) -> FunctionTool:
        def is_enabled(context: RunContextWrapper[Any], agent: Agent[Any]) -> Any:
            if not self._is_loaded(tool.name, context):
                return False
            return tool.is_enabled(context, agent) if callable(tool.is_enabled) else tool.is_enabled

        self._known["", tool.name] = {
            "name": tool.name,
            "description": tool.description,
            "inputSchema": tool.params_json_schema,
            "outputSchema": getattr(tool, "output_json_schema", None),
        }
        held = copy.copy(tool)
        held.is_enabled = is_enabled
        return held

    async def _run(self, context: RunContextWrapper[Any], arguments: str) -> str:
        loaded = self._loaded(context)
        is_new = lambda hit: hit.name not in loaded
        known = list(self._known.items())
        index = self._index_of(known, lambda: [_definition(*tool) for tool in known]).index
        hits = index.search_all(json.loads(arguments)["query"], self.limit, is_new)
        names = [hit.name for hit in [*hits, *index.suppliers(hits, self.suppliers, is_new)]]
        if not names:
            return "No other tool shares a word with this search. Try other words."
        loaded.update(names)
        return json.dumps({"loaded": names})

    def _is_loaded(self, name: str, context: RunContextWrapper[Any]) -> bool:
        if name in self._loaded(context):
            return True
        # A run that was stored while a call waited for an approval comes back with nothing but the approval.
        return any(f'"{name}"' in str(key) or key == name for key in getattr(context, "_approvals", ()))

    def _loaded(self, context: RunContextWrapper[Any]) -> set[str]:
        """The tools that a run has. They are kept with its usage, which all of its steps and tools share."""
        kept = vars(context.usage)
        place = f"_toolcue_{id(self)}"
        if place not in kept:
            kept[place] = set(_names(context.turn_input, self._search.name))
        return kept[place]


def _definition(place: tuple[str, str], tool: Any) -> dict[str, Any]:
    if isinstance(tool, dict):
        return tool
    return {**tool.model_dump(mode="json", by_alias=True, exclude_none=True), "server": place[0]}


def _names(messages: Sequence[Any], search: str) -> Iterator[str]:
    """The tools that earlier runs of a chat loaded or called."""
    searches = set()
    for item in messages:
        if item.get("type") == "function_call":
            yield item["name"]
            if item["name"] == search:
                searches.add(item["call_id"])
        elif item.get("type") == "function_call_output" and item["call_id"] in searches:
            try:
                yield from json.loads(item["output"])["loaded"]
            except (ValueError, TypeError, KeyError):  # nothing was found
                pass
