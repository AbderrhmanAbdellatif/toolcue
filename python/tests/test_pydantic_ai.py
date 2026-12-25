from itertools import starmap

import pytest

pytest.importorskip("pydantic_ai")

from pydantic_ai import Agent, Tool
from pydantic_ai.capabilities import ToolSearch
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import FunctionModel
from toolcue import lessons
from toolcue.pydantic_ai import ToolcueSearch, search, search_with_suppliers

TOOLS = {
    "send_email": "Send a message to a person.",
    "search_email": "Find messages in the inbox.",
    "create_event": "Add an event to the calendar.",
    "get_weather": "Get the forecast for a city.",
    "query_air_quality": "获取指定城市的当前空气质量指数。",
}


def tool(name, description):
    return Tool(lambda: f"{name} ran", name=name, description=description, defer_loading=True)


def run(*calls, strategy=search, tools=tuple(starmap(tool, TOOLS.items())), max_results=1, messages=None):
    """What an agent answers when its model makes these calls, one after the other."""
    answers = []

    def model(messages, info):
        answers.extend(p.content for p in messages[-1].parts if isinstance(p, ToolReturnPart))
        if len(answers) == len(calls):
            return ModelResponse(parts=[TextPart("done")])
        return ModelResponse(parts=[ToolCallPart(*calls[len(answers)])])

    agent = Agent(
        FunctionModel(model),
        tools=tools,
        capabilities=[ToolSearch(strategy=strategy, max_results=max_results)],
    )
    result = agent.run_sync("go")
    if messages is not None:
        messages.extend(result.all_messages())
    return answers


def found(*searches, **options):
    calls = [("search_tools", {"queries": queries}) for queries in searches]
    return [[tool["name"] for tool in answer["discovered_tools"]] for answer in run(*calls, **options)]


def test_the_agent_can_call_what_it_found():
    answers = run(("search_tools", {"queries": ["weather forecast"]}), ("get_weather", {}))
    assert answers[-1] == "get_weather ran"


def test_searching_again_brings_other_tools():
    assert found(["email"], ["email"]) == [["search_email"], ["send_email"]]


def test_every_query_gets_a_tool():
    assert set(found(["weather in the city", "add to my calendar"], max_results=2)[0]) == {"get_weather", "create_event"}


def test_every_line_of_a_query_gets_a_tool():
    lines = "weather forecast, temperature\nadd calendar event, schedule meeting"
    assert set(found([lines], max_results=2)[0]) == {"get_weather", "create_event"}


def test_languages_without_spaces():
    assert found(["空气质量"]) == [["query_air_quality"]]


def test_nothing_fits():
    assert found(["xylophone"]) == [[]]


def test_learns_from_the_messages_of_a_run():
    messages = []
    search = ToolcueSearch()
    calls = [("search_tools", {"queries": [query]}) for query in ("take an umbrella?", "weather forecast")]
    run(*calls, ("get_weather", {}), strategy=search, messages=messages)
    pairs = lessons(messages, search="search_tools")
    assert pairs == [("weather forecast", "get_weather"), ("take an umbrella?", "get_weather")]

    assert found(["an umbrella today?"], strategy=search) == [[]]
    for request, name in pairs:
        search.learn(request, name)
    assert found(["an umbrella today?"], strategy=search) == [["get_weather"]]
    assert found(["an umbrella today?"]) == [[]]


def test_a_failed_call_teaches_nothing():
    messages = []
    run(("search_tools", {"queries": ["weather forecast"]}), ("get_weather", {"no": 1}), messages=messages)
    assert lessons(messages, search="search_tools") == []


def test_suppliers_come_after_the_best_five():
    def send_message(channel_id: str) -> None:
        """Send a message."""

    tools = [
        Tool(send_message, defer_loading=True),
        tool("list_channels", "Show all rooms."),
        *(tool(f"message_{number}", "Message, message.") for number in range(9)),
    ]
    plain = found(["send a message"], tools=tools, max_results=10)[0]
    names = found(["send a message"], tools=tools, max_results=10, strategy=search_with_suppliers)[0]
    assert "list_channels" not in plain
    assert names == [*plain[:5], "list_channels", *plain[5:9]]

    first, second = found(["send"], ["message"], tools=tools[:3], max_results=3, strategy=search_with_suppliers)
    assert first == ["send_message", "list_channels"]
    assert second == ["message_0", "send_message"]
