import pytest

pytest.importorskip("pydantic_ai")

from pydantic_ai import Agent, Tool
from pydantic_ai.capabilities import ToolSearch
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import FunctionModel
from toolcue.pydantic_ai import search

TOOLS = {
    "send_email": "Send a message to a person.",
    "search_email": "Find messages in the inbox.",
    "create_event": "Add an event to the calendar.",
    "get_weather": "Get the forecast for a city.",
    "query_air_quality": "获取指定城市的当前空气质量指数。",
}


def run(*calls, max_results=1):
    """What an agent answers when its model makes these calls, one after the other."""
    answers = []

    def model(messages, info):
        answers.extend(p.content for p in messages[-1].parts if isinstance(p, ToolReturnPart))
        if len(answers) == len(calls):
            return ModelResponse(parts=[TextPart("done")])
        return ModelResponse(parts=[ToolCallPart(*calls[len(answers)])])

    def tool(name, description):
        return Tool(lambda: f"{name} ran", name=name, description=description, defer_loading=True)

    agent = Agent(
        FunctionModel(model),
        tools=[tool(*item) for item in TOOLS.items()],
        capabilities=[ToolSearch(strategy=search, max_results=max_results)],
    )
    agent.run_sync("go")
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


def test_languages_without_spaces():
    assert found(["空气质量"]) == [["query_air_quality"]]


def test_nothing_fits():
    assert found(["xylophone"]) == [[]]
