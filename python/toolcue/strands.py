"""Tool search for Strands Agents.

    from strands import Agent
    from toolcue.strands import ToolSearch

    agent = Agent(tools=[...], plugins=[ToolSearch(many_tools)])
"""

from __future__ import annotations

import json
from collections.abc import Iterator, Sequence
from typing import Any

from strands import Agent, ToolContext, tool
from strands.middleware import InvokeModelContext, InvokeModelStage
from strands.plugins import Plugin
from strands.types.content import Messages

from . import HOW_TO_SEARCH
from ._rank import Learner

__all__ = ["ToolSearch"]


class ToolSearch(Learner, Plugin):
    """Holds tools back until the model has searched for them.

    The model gets a tool for its searches, and from its next step on the tools that they
    found. `tools` takes what the `tools` of an agent takes, such as functions with `@tool`
    and an `MCPClient`.

    A search loads `limit` tools. `suppliers` is how many to add when they give ids or names
    that these need, as `list_channels` does for `send_message`. `how_to_search` tells the
    model how to search. The default asks for English words, and for some in the language of the user.

    To make later searches better, give `learn` what `toolcue.lessons` finds in the messages
    of an agent.
    """

    name = "toolcue"

    def __init__(
        self,
        tools: Sequence[Any],
        *,
        limit: int = 5,
        suppliers: int = 0,
        search_tool_name: str = "search_tools",
        how_to_search: str = HOW_TO_SEARCH,
    ) -> None:
        Learner.__init__(self)
        Plugin.__init__(self)
        self.limit = limit
        self.suppliers = suppliers
        self._sources = list(tools)
        self._held: set[str] = set()
        self._search = search_tool_name
        query = {"type": "string", "description": how_to_search}

        @tool(
            name=search_tool_name,
            description="Finds more tools and loads them for your next step.",
            inputSchema={"json": {"type": "object", "properties": {"query": query}, "required": ["query"]}},
            context=True,
        )
        def search(query: str, tool_context: ToolContext) -> str:
            names = self._find(query, tool_context.agent)
            if names:
                return json.dumps({"loaded": names})
            return "No other tool shares a word with this search. Try other words."

        self._tools.append(search)

    def init_agent(self, agent: Agent) -> None:
        self._held.update(agent.tool_registry.process_tools(self._sources))
        agent.add_middleware(InvokeModelStage.Input, self._offer)

    def _offer(self, context: InvokeModelContext) -> InvokeModelContext:
        """Leaves out the tools that this chat has not found."""
        specs = {spec["name"]: spec for spec in context.tool_specs}
        there = [spec for name, spec in specs.items() if name not in self._held]
        # The found tools come last, so that a prompt cache keeps what stands before them.
        found = [specs[name] for name in self._found(context.messages) if name in specs]
        return context.replace(tool_specs=[*there, *found])

    def _find(self, query: str, agent: Agent) -> list[str]:
        known = set(self._found(agent.messages))
        specs = [spec for spec in agent.tool_registry.get_all_tool_specs() if spec["name"] in self._held]
        index = self._index_of(specs, lambda: [_definition(spec) for spec in specs]).index
        is_new = lambda hit: hit.name not in known
        hits = index.search_all(query, self.limit, is_new)
        return [hit.name for hit in [*hits, *index.suppliers(hits, self.suppliers, is_new)]]

    def _found(self, messages: Messages) -> list[str]:
        """The tools that the searches of a chat loaded, and those that it called, each once."""
        return [name for name in dict.fromkeys(self._names(messages)) if name in self._held]

    def _names(self, messages: Messages) -> Iterator[str]:
        searches = set()
        for part in (part for message in messages for part in message["content"]):
            if "toolUse" in part:
                yield part["toolUse"]["name"]
                if part["toolUse"]["name"] == self._search:
                    searches.add(part["toolUse"]["toolUseId"])
            elif "toolResult" in part and part["toolResult"]["toolUseId"] in searches:
                for answer in part["toolResult"]["content"]:
                    yield from _loaded(answer.get("text", ""))


def _loaded(answer: str) -> list[str]:
    try:
        return json.loads(answer)["loaded"]
    except (ValueError, TypeError, KeyError):
        return []


def _definition(spec: Any) -> dict[str, Any]:
    schemas = {field: spec[field]["json"] for field in ("inputSchema", "outputSchema") if spec.get(field)}
    return {"name": spec["name"], "description": spec["description"], **schemas}
