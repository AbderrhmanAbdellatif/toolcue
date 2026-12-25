import asyncio
import copy
import json

import pytest

pytest.importorskip("agents.mcp")

from agents import Agent, Model, ModelResponse, RunConfig, Runner, RunState, Usage, function_tool
from agents.mcp import MCPServer, ToolFilterContext
from mcp.types import CallToolResult, TextContent, Tool
from openai.types.responses import ResponseFunctionToolCall, ResponseOutputMessage, ResponseOutputText

from toolcue import HOW_TO_SEARCH, lessons
from toolcue.openai_agents import ToolSearch

QUIET = RunConfig(tracing_disabled=True)


@function_tool
def create_event(starts: str) -> str:
    """Add an event to the calendar."""
    return f"added at {starts}"


@function_tool(needs_approval=True)
def pay(amount: float) -> str:
    """Transfer money."""
    return f"paid {amount}"


@function_tool
def list_issues(repository: str) -> str:
    """Show what is open."""
    return "none"


@function_tool
def get_time() -> str:
    """The time now."""
    return "12:00"


class Scripted(Model):
    """Makes the given calls, a list for each step, and notes the tools that it was sent."""

    def __init__(self, *steps):
        self.steps = list(steps)
        self.seen = []

    async def get_response(self, system_instructions, input, model_settings, tools, *args, **options):
        self.seen.append(tools)
        calls = self.steps.pop(0) if self.steps else []
        output = [
            ResponseFunctionToolCall(
                type="function_call", name=name, arguments=json.dumps(value), call_id=f"{len(self.seen)}_{at}"
            )
            for at, (name, value) in enumerate(calls)
        ]
        text = ResponseOutputText(type="output_text", text="Done.", annotations=[])
        done = ResponseOutputMessage(id="1", type="message", role="assistant", status="completed", content=[text])
        return ModelResponse(output=output or [done], usage=Usage(requests=1), response_id=None)

    def stream_response(self, *args, **options):
        raise NotImplementedError

    @property
    def names(self):
        return [[tool.name for tool in tools] for tools in self.seen]


def run(agent, input):
    return asyncio.run(Runner.run(agent, input, run_config=QUIET))


def search(query):
    return "search_tools", {"query": query}


def chat(search, *steps, always=(get_time,)):
    """Gives the names of the tools in each step, and the messages."""
    model = Scripted(*steps)
    result = run(Agent(name="Assistant", model=model, tools=[*always, *search]), "Lunch with Anna at noon")
    return model.names, result.to_input_list()


def answers(messages):
    return [item["output"] for item in messages if item.get("type") == "function_call_output"]


def test_the_model_has_the_tools_from_the_step_after_the_search_on():
    model = Scripted([search("add a calendar event")], [("create_event", {"starts": "noon"})])
    agent = Agent(name="Assistant", model=model, tools=[get_time, *ToolSearch([create_event, list_issues])])
    messages = run(agent, "Lunch with Anna at noon").to_input_list()
    before, after = ["get_time", "search_tools"], ["get_time", "search_tools", "create_event"]
    assert model.names == [before, after, after]
    assert answers(messages) == ['{"loaded": ["create_event"]}', "added at noon"]
    assert model.seen[0][1].params_json_schema["properties"]["query"]["description"] == HOW_TO_SEARCH

    run(agent, [*messages, {"role": "user", "content": "Thanks"}])
    run(agent, "Another chat")
    assert model.names[3:] == [after, before]


def test_another_search_brings_tools_that_are_not_there_yet():
    everything = ("find", {"query": "event\nissues\npay"})
    options = {"limit": 2, "search_tool_name": "find", "how_to_search": "Ein paar Wörter."}
    tools = ToolSearch([create_event, list_issues, pay], **options)
    names, messages = chat(tools, [everything], [everything], [everything], always=[])
    assert [len(step) for step in names] == [1, 3, 4, 4]
    assert "Try other words" in answers(messages)[2]


def test_a_tool_can_be_off_for_a_reason_of_its_own():
    off = copy.copy(create_event)
    for is_enabled, expected in [(False, 2), (lambda context, agent: False, 2), (lambda context, agent: True, 3)]:
        off.is_enabled = is_enabled
        assert len(chat(ToolSearch([off, list_issues]), [search("event")])[0][1]) == expected
    assert create_event.is_enabled is True


def test_an_approved_call_finds_its_tool_again():
    async def approved(agent, state):
        for item in state.get_interruptions():
            state.approve(item)
        return await Runner.run(agent, state, run_config=QUIET)

    async def again(agent, result, store):
        state = result.to_state()
        return await approved(agent, await RunState.from_string(agent, state.to_string()) if store else state)

    for store in (False, True):
        model = Scripted([search("transfer money")], [("pay", {"amount": 5})])
        agent = Agent(name="Assistant", model=model, tools=[*ToolSearch([pay, create_event])])
        result = run(agent, "Pay Anna")
        assert len(result.interruptions) == 1
        assert answers(asyncio.run(again(agent, result, store)).to_input_list())[1] == "paid 5.0"
        assert model.names[-1] == ["search_tools", "pay"]


class Office(MCPServer):
    """An MCP server without a connection."""

    name = "office"

    def __init__(self, tools, tool_filter):
        super().__init__()
        self.tools, self.tool_filter = tools, tool_filter

    async def connect(self):
        pass

    async def cleanup(self):
        pass

    async def list_tools(self, run_context=None, agent=None):
        context = ToolFilterContext(run_context=run_context, agent=agent, server_name=self.name)
        return [tool for tool in self.tools if self.tool_filter(context, tool)]

    async def call_tool(self, tool_name, arguments, meta=None):
        return CallToolResult(content=[TextContent(type="text", text=f"{tool_name} ran")])

    async def list_prompts(self):
        raise NotImplementedError

    async def get_prompt(self, name, arguments=None):
        raise NotImplementedError


def test_the_tools_of_an_mcp_server_can_be_held_back():
    tools = ToolSearch([create_event])
    schema = {"type": "object", "properties": {"floor": {"type": "integer"}}}
    described = {"open_door": "Let somebody in.", "send_parcel": "Give it to the post."}
    office = Office([Tool(name=n, description=d, inputSchema=schema) for n, d in described.items()], tools.filter)
    model = Scripted([search("open the door for a visitor\nadd event")], [("open_door", {"floor": 1})])
    agent = Agent(name="Assistant", model=model, tools=[*tools], mcp_servers=[office])
    messages = run(agent, "Anna is here").to_input_list()
    assert sorted(model.names[0]) == ["search_tools"]
    assert sorted(model.names[1]) == ["create_event", "open_door", "search_tools"]
    assert "open_door ran" in str(answers(messages)[1])


@function_tool
def send_message(channel_id: str, text: str) -> str:
    """Send a message."""
    return "sent"


@function_tool
def list_channels() -> str:
    """Show all."""
    return ""


def test_finds_by_parameters_and_brings_what_the_found_tools_need():
    tools = [send_message, list_channels, list_issues]
    for query, options, expected in [
        ("which repository?", {}, ["list_issues"]),
        ("message the team", {}, ["send_message"]),
        ("message the team", {"suppliers": 3}, ["send_message", "list_channels"]),
    ]:
        assert chat(ToolSearch(tools, **options), [search(query)])[0][1][2:] == expected


def test_learns_from_the_messages_of_a_run():
    tools = ToolSearch([create_event, list_issues])
    lunch = [search("book a table")]
    assert chat(tools, lunch)[0][1] == ["get_time", "search_tools"]
    pairs = lessons(chat(tools, lunch, [search("add event")], [("create_event", {"starts": "noon"})])[1], "search_tools")
    assert pairs == [("add event", "create_event"), ("book a table", "create_event")]
    for pair in pairs:
        tools.learn(*pair)
    assert chat(tools, lunch)[0][1] == ["get_time", "search_tools", "create_event"]
