import asyncio
import json

import pytest

pytest.importorskip("livekit.agents.beta.toolsets.tool_search")

from livekit.agents import Agent, AgentSession, function_tool, llm
from livekit.agents.beta.toolsets import ToolProxyToolset, ToolSearchToolset
from livekit.agents.beta.toolsets.tool_search import SearchItem
from livekit.agents.types import DEFAULT_API_CONNECT_OPTIONS

from toolcue import lessons
from toolcue.livekit import ToolcueSearchStrategy


@function_tool
async def createEvent(title: str) -> str:
    """Add an event to the calendar."""
    return f"created {title}"


@function_tool
async def get_weather(city: str) -> str:
    """الحصول على حالة الطقس"""
    return f"صحو في {city}"


class Group(llm.Toolset):
    """Tools that belong together, as those of an MCP server do."""

    @function_tool
    async def send(self, to: str) -> str:
        """Send a message."""
        return f"sent to {to}"


office, warehouse = Group(id="office"), Group(id="warehouse")
ITEMS = [
    SearchItem(createEvent, "createEvent", "Add an event to the calendar.", {"title": ""}),
    SearchItem(get_weather, "get_weather", "الحصول على حالة الطقس"),
    SearchItem(office, "query_air_quality", "获取指定城市的当前空气质量指数。"),
    SearchItem(office, "send", "Send a message.", {"to": "A colleague"}),
    SearchItem(warehouse, "send", "Send a message."),
]


def found(query, items=ITEMS, max_results=5):
    return [(hit.source.id, hit.name) for hit in ToolcueSearchStrategy().search(query, items, max_results)]


def test_ranks_the_tools_that_livekit_passes():
    assert found("create an event") == [("createEvent", "createEvent")]
    assert found("الطقس اليوم") == [("get_weather", "get_weather")]
    assert found("空气质量怎么样") == [("office", "query_air_quality")]
    assert found("which colleague?") == [("office", "send")]
    assert found("warehouse send")[0] == ("warehouse", "send")
    assert len(found("send")) == 2
    assert len(found("send", max_results=1)) == 1
    assert found("quantum") == []
    assert found("send", []) == []


def test_each_line_of_a_search_gets_a_tool():
    lines = "create calendar event, schedule meeting\nair quality, 空气质量"
    assert set(found(lines, max_results=2)) == {("createEvent", "createEvent"), ("office", "query_air_quality")}


def test_suppliers_come_after_the_hits():
    items = [
        SearchItem(createEvent, "send_message", "Send a message.", {"channel_id": "", "text": ""}),
        SearchItem(get_weather, "list_channels", "Show all rooms."),
    ]
    assert ToolcueSearchStrategy().search("message", items, 1) == items[:1]
    assert ToolcueSearchStrategy(suppliers=3).search("message", items, 1) == items


def test_one_strategy_can_serve_two_toolsets():
    strategy = ToolcueSearchStrategy()
    first, second = ITEMS[:1], ITEMS[1:]
    strategy.build_index(first)
    strategy.build_index(second)
    assert strategy.search("event", first, 5) == first
    assert strategy.search("event", second, 5) == []
    strategy.cleanup()
    assert strategy.search("event", first, 5) == first


class Scripted(llm.LLM):
    """Makes the given tool calls, then answers. Notes the tools that it was sent."""

    def __init__(self, *calls):
        super().__init__()
        self.calls, self.seen = list(calls), []

    def chat(self, *, chat_ctx, tools=None, conn_options=DEFAULT_API_CONNECT_OPTIONS, **_):
        self.seen.append([tool.id for tool in tools or []])
        call = self.calls.pop(0) if self.calls else None
        return Reply(self, call, chat_ctx=chat_ctx, tools=tools or [], conn_options=conn_options)


class Reply(llm.LLMStream):
    def __init__(self, model, call, **options):
        super().__init__(model, **options)
        self.call = call

    async def _run(self):
        delta = llm.ChoiceDelta(role="assistant", content="Done.")
        if self.call:
            name, arguments = self.call
            call = llm.FunctionToolCall(name=name, arguments=json.dumps(arguments), call_id=name)
            delta = llm.ChoiceDelta(role="assistant", tool_calls=[call])
        self._event_ch.send_nowait(llm.ChatChunk(id="1", delta=delta))


def run(toolset, *calls):
    """A session whose model makes these calls: what the tools answer, what the model sees, what is kept."""

    async def talk():
        model = Scripted(*calls)
        async with AgentSession(llm=model) as session:
            search = toolset(
                id="search",
                tools=[createEvent, get_weather, Group(id="office")],
                search_strategy=ToolcueSearchStrategy(),
            )
            await session.start(Agent(instructions="Help.", tools=[search]))
            result = await session.run(user_input="Plan a party.")
            answers = [event.item.output for event in result.events if event.type == "function_call_output"]
            return answers, model.seen, session.history.items

    return asyncio.run(talk())


SEARCH = ("tool_search", {"query": "create event"})


def test_agent_finds_a_tool_and_calls_it():
    answers, seen, _ = run(ToolSearchToolset, SEARCH, ("createEvent", {"title": "Party"}))
    assert answers[-1] == "created Party"
    assert seen == [["tool_search"], ["tool_search", "createEvent"], ["tool_search", "createEvent"]]


def test_agent_calls_a_tool_through_the_proxy():
    call = ("call_tool", {"name": "createEvent", "parameters": {"title": "Party"}})
    answers, seen, items = run(ToolProxyToolset, SEARCH, call)
    assert json.loads(answers[0].splitlines()[0])["name"] == "createEvent"
    assert answers[-1] == "created Party"
    assert seen == [["tool_search", "call_tool"]] * 3
    assert lessons(items, search="tool_search") == [("create event", "createEvent")]
