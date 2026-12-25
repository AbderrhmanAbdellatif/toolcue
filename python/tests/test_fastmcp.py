import asyncio

import pytest

pytest.importorskip("fastmcp")

from fastmcp import Client, FastMCP
from toolcue import HOW_TO_SEARCH
from toolcue.fastmcp import ToolcueSearchTransform


def server(transform=None, **options):
    mcp = FastMCP("office")

    @mcp.tool
    def createEvent(title: str) -> str:
        """Add an event to the calendar."""
        return f"created {title}"

    @mcp.tool
    def send_email(to: str) -> str:
        """Send a message to a person."""
        return f"sent to {to}"

    @mcp.tool(description="获取指定城市的当前空气质量指数。")
    def query_air_quality(city: str) -> str:
        return "good"

    mcp.add_transform(transform or ToolcueSearchTransform(**options))
    return mcp


def ask(mcp, *calls):
    async def talk():
        async with Client(mcp) as client:
            names = [tool.name for tool in await client.list_tools()]
            results = [await client.call_tool(name, args) for name, args in calls]
            return names, [result.structured_content["result"] for result in results]

    return asyncio.run(talk())


def found(mcp, query):
    return [tool["name"] for tool in ask(mcp, ("search_tools", {"query": query}))[1][0]]


def test_the_model_sees_two_tools_and_reaches_the_rest():
    names, answers = ask(
        server(),
        ("search_tools", {"query": "create a calendar event"}),
        ("call_tool", {"name": "createEvent", "arguments": {"title": "lunch"}}),
    )
    assert names == ["search_tools", "call_tool"]
    assert answers[0][0]["name"] == "createEvent"
    assert answers[0][0]["inputSchema"]["required"] == ["title"]
    assert answers[1] == "created lunch"


def test_the_model_is_told_how_to_search():
    async def described(**options):
        async with Client(server(**options)) as client:
            return next(tool for tool in await client.list_tools() if tool.name == "search_tools")

    search = asyncio.run(described())
    assert search.inputSchema["properties"] == {"query": {"type": "string", "description": HOW_TO_SEARCH}}
    assert search.inputSchema["required"] == ["query"]
    assert search.description.startswith("Finds tools by what they do")
    own = asyncio.run(described(how_to_search="用中文搜索。"))
    assert own.inputSchema["properties"]["query"]["description"] == "用中文搜索。"


def test_each_line_of_a_search_gets_a_tool():
    lines = "create calendar event, schedule meeting\nsend email, write message"
    assert set(found(server(max_results=2), lines)) == {"createEvent", "send_email"}


def test_names_and_languages():
    mcp = server(max_results=1)
    assert found(mcp, "create_event") == ["createEvent"]
    assert found(mcp, "空气质量") == ["query_air_quality"]
    assert found(mcp, "xylophone") == []


def test_the_limit_and_the_pinned_tools():
    mcp = server(max_results=1, always_visible=["send_email"])
    assert ask(mcp)[0] == ["send_email", "search_tools", "call_tool"]
    assert len(found(mcp, "calendar event person city")) == 1


def test_suppliers_come_after_the_hits():
    def chat(**options):
        mcp = FastMCP("chat")

        @mcp.tool
        def send_message(channel_id: str, team: str) -> str:
            """Send a message."""

        @mcp.tool
        def list_channels() -> str:
            """Show all rooms."""

        @mcp.tool
        def whoami() -> dict:
            """Who you are."""

        mcp.add_transform(ToolcueSearchTransform(max_results=1, **options))
        return mcp

    assert found(chat(), "message") == ["send_message"]
    assert found(chat(suppliers=3), "message") == ["send_message", "list_channels"]
    assert found(chat(suppliers=3), "rooms") == ["list_channels"]


def test_learns_what_the_server_tells():
    transform = ToolcueSearchTransform()
    mcp = server(transform)
    assert found(mcp, "book a table") == []
    transform.learn("book a table for two", "createEvent")
    assert found(mcp, "book a table") == ["createEvent"]
    assert found(server(), "book a table") == []


def test_changes_to_the_server_are_seen():
    mcp = server()
    assert found(mcp, "translate") == []

    @mcp.tool
    def translate(text: str) -> str:
        """Translate a text."""
        return text

    assert found(mcp, "translate") == ["translate"]
