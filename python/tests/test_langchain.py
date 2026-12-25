import asyncio
from datetime import date

import pytest

pytest.importorskip("langchain.agents.middleware.tool_search")

from langchain.agents import create_agent
from langchain.agents.middleware import ToolSearchMiddleware
from langchain.tools import tool
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage
from langchain_core.tools import StructuredTool, Tool

from toolcue import lessons
from toolcue.langchain import ToolcueToolRetriever


@tool
def createEvent(title: str) -> str:
    """Add an event to the calendar."""
    return f"created {title}"


@tool
def send_email(to: str) -> str:
    """Send a message to a person."""
    return f"sent to {to}"


def described(name, description, server="office", properties=None, required=()):
    """A tool as `langchain.mcp` makes it. MCP lets a schema without arguments leave out `properties`."""
    schema = {"type": "object", "properties": properties, "required": list(required)} if properties else {"type": "object"}
    metadata = {"mcp": {"server": {"name": server, "version": "1"}}}
    return StructuredTool(name=name, description=description, args_schema=schema, metadata=metadata, func=lambda: "ok")


TOOLS = [
    createEvent,
    send_email,
    described("get_weather", "الحصول على حالة الطقس"),
    described("query_air_quality", "获取指定城市的当前空气质量指数。"),
]


def found(query, tools=TOOLS, **options):
    return [hit.tool.name for hit in ToolcueToolRetriever(**options).retrieve(query, tools, None)]


def agent(*calls):
    """An agent whose model makes these calls, and the tools that the model sees at each step."""
    seen = []

    class Scripted(GenericFakeChatModel):
        def bind_tools(self, tools, **_):
            seen.append([tool.name for tool in tools])
            return self

    replies = [
        AIMessage("", tool_calls=[{"name": name, "args": args, "id": str(i)}]) for i, (name, args) in enumerate(calls)
    ]
    search = ToolSearchMiddleware(retriever=ToolcueToolRetriever(), searchable_tools=TOOLS)
    return create_agent(Scripted(messages=iter([*replies, AIMessage("done")])), TOOLS, middleware=[search]), seen


CALLS = [("tool_search", {"query": "create a calendar event"}), ("createEvent", {"title": "lunch"})]
START = {"messages": [("user", "Lunch at noon")]}


def test_the_agent_can_call_what_it_found():
    it, seen = agent(*CALLS)
    answer = it.invoke(START)["messages"][-2].content
    assert seen == [["tool_search"], ["tool_search", "createEvent"], ["tool_search", "createEvent"]]
    assert answer == "created lunch"


def test_the_same_with_async():
    it, _ = agent(*CALLS)
    assert asyncio.run(it.ainvoke(START))["messages"][-2].content == "created lunch"


def test_names_and_languages():
    assert found("create_event") == ["createEvent"]
    assert found("كيف طقس القاهرة؟") == ["get_weather"]
    assert found("空气质量") == ["query_air_quality"]
    assert found("xylophone") == []


def test_each_line_of_a_search_gets_a_tool():
    lines = "create calendar event, schedule meeting\nsend email, write message"
    assert set(found(lines, k=2)) == {"createEvent", "send_email"}


def test_the_server_counts():
    tools = [described("list_items", "Lists items.", "jira"), described("read_items", "Reads items.", "github")]
    assert found("items on github", tools)[0] == "read_items"
    assert found("mcp__jira__list_items", tools)[0] == "list_items"
    same = [described("search", "Searches.", "github"), described("search", "Searches.", "jira")]
    assert [hit.tool for hit in ToolcueToolRetriever().retrieve("search jira", same, None)] == [same[1], same[0]]


def test_the_limit():
    assert len(found("calendar event message person")) == 2
    assert len(found("calendar event message person", k=1)) == 1


def test_suppliers_come_after_the_hits():
    @tool
    def send_message(channel_id: str, text: str) -> str:
        """Send a message."""

    @tool
    def list_channels() -> str:
        """Show all rooms."""

    asks = described("archive", "Closes a room.", "chat", {"channel_id": {"type": "string"}}, ["channel_id"])
    gives = described("list_channels", "Shows all of them.", "chat")
    for tools, query in [([send_message, list_channels], "message"), ([gives, asks], "close")]:
        assert len(found(query, tools)) == 1
        hits = ToolcueToolRetriever(k=1, suppliers=3).retrieve(query, tools, None)
        assert [hit.tool.name for hit in hits][1:] == ["list_channels"]
        assert hits[0].score > 0 and hits[1].score is None


def test_learns_from_the_messages_of_a_run():
    it, _ = agent(("tool_search", {"query": "arrange lunch"}), *CALLS, ("send_email", {"nobody": 1}))
    messages = it.invoke(START)["messages"]
    assert messages[-2].status == "error"
    pairs = lessons(messages, search="tool_search")
    assert pairs == [("create a calendar event", "createEvent"), ("arrange lunch", "createEvent")]

    retriever = ToolcueToolRetriever()
    names = lambda query, tools=TOOLS: [hit.tool.name for hit in retriever.retrieve(query, tools, None)]
    assert names("arrange a lunch") == []
    for request, name in pairs:
        retriever.learn(request, name)
    assert names("arrange a lunch") == ["createEvent"]
    assert names("arrange a lunch", TOOLS[1:]) == []
    assert names("arrange a lunch", TOOLS[:1]) == ["createEvent"]
    assert found("arrange a lunch") == []


def test_learns_about_the_tools_of_a_server():
    tools = [described("open", "Opens it.", "door"), described("open", "Opens it.", "file"), described("shut", "", "door")]
    retriever = ToolcueToolRetriever()
    assert retriever.retrieve("let Anna in", tools, None) == []
    retriever.learn("let Anna in", "open")
    assert [hit.tool for hit in retriever.retrieve("let Bob in", tools, None)] == []
    assert [hit.tool for hit in retriever.retrieve("let Anna in", tools, None)] == tools[:2]


def test_an_odd_tool_does_not_stop_the_search():
    odd = [
        described("lost", "Has a reference to nothing.", properties={"a": {"$ref": "#/definitions/lost"}}),
        described("values", "Has no JSON.", properties={"a": {"default": date(2026, 1, 1), "maximum": float("inf")}}),
        Tool("run_sql", str, "Runs SQL, as a custom tool of OpenAI.", metadata={"type": "custom_tool"}),
    ]
    assert found("calendar event", [*odd, createEvent]) == ["createEvent"]
    assert found("run sql", [*odd, createEvent])[0] == "run_sql"
    for metadata in [
        None,
        {"mcp": None},
        {"mcp": "office"},
        {"mcp": {"server": None}},
        {"mcp": {"server": {"name": 1}}},
    ]:
        assert found("calendar event", [createEvent.model_copy(update={"metadata": metadata})]) == ["createEvent"]
    named = createEvent.model_copy(update={"metadata": {"mcp": {"server": "office"}}})
    assert found("office", [named, send_email]) == ["createEvent"]
