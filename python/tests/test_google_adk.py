import asyncio

import pytest

pytest.importorskip("google.adk")

from google.adk.agents import Agent
from google.adk.models import BaseLlm, LlmResponse
from google.adk.runners import InMemoryRunner
from google.adk.tools import FunctionTool
from google.adk.tools.base_toolset import BaseToolset
from google.genai import types

from toolcue import HOW_TO_SEARCH, lessons
from toolcue.google_adk import ToolSearchToolset


def create_event(starts: str) -> str:
    """Add an event to the calendar."""
    return f"added at {starts}"


def list_issues(repository: str) -> list[str]:
    """Show what is open."""
    return []


def get_time() -> str:
    """The time now."""
    return "12:00"


def named(name):
    """A tool with a name and nothing else."""

    def tool() -> str:
        return name

    tool.__name__ = name
    return tool


class Scripted(BaseLlm):
    """Makes the given calls, a list for each step, and notes the tools that it was sent."""

    steps: list
    seen: list = []

    async def generate_content_async(self, llm_request, stream=False):
        declarations = [one for tool in llm_request.config.tools or [] for one in tool.function_declarations or []]
        self.seen.append(declarations)
        calls = self.steps.pop(0) if self.steps else []
        parts = [types.Part(function_call=types.FunctionCall(name=name, args=args)) for name, args in calls]
        content = types.Content(role="model", parts=parts or [types.Part(text="Done.")])
        yield LlmResponse(content=content)


def chat(toolset, *requests):
    """One session, with the steps of the model for each request. Gives the names of the tools in each step."""

    async def run():
        model = Scripted(model="scripted", steps=[step for steps in requests for step in [*steps, []]], seen=[])
        runner = InMemoryRunner(agent=Agent(name="assistant", model=model, tools=[get_time, toolset]))
        session = await runner.session_service.create_session(app_name=runner.app_name, user_id="u")
        events = []
        for _ in requests:
            message = types.Content(role="user", parts=[types.Part(text="Lunch with Anna at noon")])
            async for event in runner.run_async(user_id="u", session_id=session.id, new_message=message):
                events.append(event)
        return [[one.name for one in step] for step in model.seen], events, model

    return asyncio.run(run())


def search(query):
    return "search_tools", {"query": query}


def answers(events):
    parts = [part for event in events for part in (event.content.parts if event.content else [])]
    return [part.function_response.response for part in parts if part.function_response]


def test_the_model_has_the_tools_from_the_step_after_the_search_on():
    toolset = ToolSearchToolset([create_event, list_issues])
    seen, events, model = chat(toolset, [[search("add a calendar event")], [("create_event", {"starts": "noon"})]], [])
    before, after = ["get_time", "search_tools"], ["get_time", "search_tools", "create_event"]
    assert seen == [before, after, after, after]
    assert answers(events) == [{"loaded": ["create_event"]}, {"result": "added at noon"}]
    query = model.seen[0][1].parameters.properties["query"]
    assert query.description == HOW_TO_SEARCH
    other_session = chat(toolset, [])[0]
    assert other_session == [before]


def test_another_search_brings_tools_that_are_not_there_yet():
    tools = [create_event, list_issues, named("create_ticket"), named("list_tickets")]
    toolset = ToolSearchToolset(tools, limit=2, search_tool_name="find", how_to_search="Ein paar Wörter.")
    everything = ("find", {"query": "event\nissues\nticket"})
    seen, events, _ = chat(toolset, [[everything], [everything], [everything], [("find", {"query": "quantum"})]])
    assert [len(names) for names in seen] == [2, 4, 6, 6, 6]
    assert [names[:4] for names in seen[1:]] == [seen[1]] * 4
    assert [answer["loaded"] for answer in answers(events)[2:]] == [[], []]
    assert "Try other words" in answers(events)[2]["note"]


def test_searches_at_the_same_time_all_count():
    seen, events, _ = chat(ToolSearchToolset([create_event, list_issues]), [[search("event"), search("issues")]])
    assert sorted(seen[1]) == ["create_event", "get_time", "list_issues", "search_tools"]
    [change] = [event.actions.state_delta for event in events if event.actions.state_delta]
    assert [sorted(names) for names in change.values()] == [["create_event", "list_issues"]]


class Office(BaseToolset):
    """Tools that come from elsewhere, as those of an MCP server do."""

    closed = False

    async def get_tools(self, readonly_context=None):
        return [FunctionTool(create_event)]

    async def process_llm_request(self, *, tool_context, llm_request):
        llm_request.append_instructions(["The office is open."])

    async def close(self):
        self.closed = True


def test_toolsets_can_be_held_back_too():
    office = Office(tool_name_prefix="office")
    toolset = ToolSearchToolset([office, list_issues])
    seen, events, _ = chat(toolset, [[search("add event")], [("office_create_event", {"starts": "noon"})]])
    assert seen[1] == ["get_time", "search_tools", "office_create_event"]
    assert answers(events)[1] == {"result": "added at noon"}
    assert [tool.name for tool in asyncio.run(toolset.get_tools())] == ["office_create_event", "list_issues"]
    asyncio.run(toolset.close())
    assert office.closed


def send_message(channel_id: str, text: str) -> str:
    """Send a message."""
    return "sent"


def list_channels() -> list[str]:
    """Show all."""
    return []


def test_finds_by_parameters_and_brings_what_the_found_tools_need():
    tools = [send_message, list_channels, list_issues]
    assert chat(ToolSearchToolset(tools), [[search("which repository?")]])[0][1][2:] == ["list_issues"]
    assert chat(ToolSearchToolset(tools), [[search("message the team")]])[0][1][2:] == ["send_message"]
    both = chat(ToolSearchToolset(tools, suppliers=3), [[search("message the team")]])[0][1][2:]
    assert sorted(both) == ["list_channels", "send_message"]


def test_learns_from_the_events_of_a_session():
    toolset = ToolSearchToolset([create_event, list_issues])
    lunch = search("book a table")
    assert chat(toolset, [[lunch]])[0][1] == ["get_time", "search_tools"]
    steps = [[lunch], [search("add event")], [("create_event", {"starts": "noon"})]]
    pairs = lessons(chat(toolset, steps)[1], search="search_tools")
    assert pairs == [("add event", "create_event"), ("book a table", "create_event")]
    for pair in pairs:
        toolset.learn(*pair)
    assert chat(toolset, [[lunch]])[0][1] == ["get_time", "search_tools", "create_event"]
