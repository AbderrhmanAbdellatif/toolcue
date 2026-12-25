import json

import pytest

pytest.importorskip("strands.middleware")

from pydantic import BaseModel
from strands import Agent, tool
from strands.models import Model
from strands.tools import ToolProvider

from toolcue import HOW_TO_SEARCH, lessons
from toolcue.strands import ToolSearch


@tool
def create_event(starts: str) -> str:
    """Add an event to the calendar.

    Args:
        starts: Date and time.
    """
    return f"added at {starts}"


@tool
def list_issues(repository: str) -> str:
    """Show what is open."""
    return "none"


@tool
def get_time() -> str:
    """The time now."""
    return "12:00"


class Scripted(Model):
    """Makes the given calls, a list for each step, and notes the tools that it was sent."""

    def __init__(self, *steps):
        self.steps = list(steps)
        self.seen = []

    def update_config(self, **config):
        pass

    def get_config(self):
        return {}

    def structured_output(self, *args, **options):
        raise NotImplementedError

    async def stream(self, messages, tool_specs=None, system_prompt=None, **options):
        self.seen.append(tool_specs)
        calls = self.steps.pop(0) if self.steps else []
        yield {"messageStart": {"role": "assistant"}}
        for name, value in calls:
            use = {"name": name, "toolUseId": f"{len(self.seen)}_{name}_{len(value)}"}
            yield {"contentBlockStart": {"start": {"toolUse": use}}}
            yield {"contentBlockDelta": {"delta": {"toolUse": {"input": json.dumps(value)}}}}
            yield {"contentBlockStop": {}}
        if not calls:
            yield {"contentBlockStart": {"start": {}}}
            yield {"contentBlockDelta": {"delta": {"text": "Done."}}}
            yield {"contentBlockStop": {}}
        yield {"messageStop": {"stopReason": "tool_use" if calls else "end_turn"}}

    @property
    def names(self):
        return [[spec["name"] for spec in specs] for specs in self.seen]


def search(query):
    return "search_tools", {"query": query}


def agent(*steps, tools=(create_event, list_issues), always=(get_time,), **options):
    model = Scripted(*steps)
    return Agent(model=model, tools=[*always], plugins=[ToolSearch(tools, **options)], callback_handler=None)


def answers(agent):
    parts = [part for message in agent.messages for part in message["content"]]
    return [part["toolResult"]["content"][0]["text"] for part in parts if "toolResult" in part]


def test_the_model_has_the_tools_from_the_step_after_the_search_on():
    chat = agent([search("add a calendar event")], [("create_event", {"starts": "noon"})])
    chat("Lunch with Anna at noon")
    before, after = ["get_time", "search_tools"], ["get_time", "search_tools", "create_event"]
    assert chat.model.names == [before, after, after]
    assert answers(chat) == ['{"loaded": ["create_event"]}', "added at noon"]
    chat("Thanks")
    assert chat.model.names[-1] == after
    [_, first] = chat.model.seen[0]
    assert first["inputSchema"]["json"]["properties"]["query"]["description"] == HOW_TO_SEARCH


def test_another_search_brings_tools_that_are_not_there_yet():
    everything = ("find", {"query": "event\nissues\ntime"})
    tools = [create_event, list_issues, get_time]
    options = {"limit": 2, "search_tool_name": "find", "how_to_search": "Ein paar Wörter."}
    chat = agent([everything], [everything], [everything], tools=tools, always=[], **options)
    chat("Hello")
    assert [len(names) for names in chat.model.names] == [1, 3, 4, 4]
    assert chat.model.names[2][:3] == chat.model.names[1]
    assert "Try other words" in answers(chat)[2]


def test_a_tool_that_the_chat_has_called_stays_when_its_search_is_forgotten():
    chat = agent([search("event")], [("create_event", {"starts": "noon"})])
    chat("Lunch with Anna at noon")
    del chat.messages[1:3]
    chat("And on Friday?")
    assert chat.model.names[-1] == ["get_time", "search_tools", "create_event"]


def test_agents_can_share_the_tools_but_not_what_they_found():
    plugin = ToolSearch([create_event, list_issues])
    one, other = (Agent(model=Scripted([search("event")]), plugins=[plugin], callback_handler=None) for _ in range(2))
    one("Hello")
    assert one.model.names == [["search_tools"], ["search_tools", "create_event"]]
    assert other.messages == []
    other("Hello")
    assert other.model.names == one.model.names


class Office(ToolProvider):
    """Tools that come from elsewhere, as those of an MCP server do."""

    async def load_tools(self, **options):
        return [create_event, list_issues]

    def add_consumer(self, consumer_id, **options):
        pass

    def remove_consumer(self, consumer_id, **options):
        pass


def test_the_tools_of_a_provider_can_be_held_back():
    chat = agent([search("event")], tools=[Office()])
    chat("Hello")
    assert chat.model.names == [["get_time", "search_tools"], ["get_time", "search_tools", "create_event"]]


def test_a_structured_answer_is_not_held_back():
    class Answer(BaseModel):
        """What the user asked for."""

        text: str

    chat = agent([("Answer", {"text": "Noon"})])
    result = chat("When?", structured_output_model=Answer)
    assert result.structured_output == Answer(text="Noon")
    assert sorted(chat.model.names[0]) == ["Answer", "get_time", "search_tools"]


@tool
def send_message(channel_id: str, text: str) -> str:
    """Send a message."""
    return "sent"


@tool
def list_channels() -> str:
    """Show all."""
    return ""


def test_finds_by_parameters_and_brings_what_the_found_tools_need():
    tools = [create_event, send_message, list_channels]
    for query, options, expected in [
        ("date?", {}, ["create_event"]),
        ("message the team", {}, ["send_message"]),
        ("message the team", {"suppliers": 3}, ["send_message", "list_channels"]),
    ]:
        chat = agent([search(query)], tools=tools, **options)
        chat("Hello")
        assert chat.model.names[1][2:] == expected


def test_learns_from_the_messages_of_an_agent():
    plugin = ToolSearch([create_event, list_issues])

    def names(*steps):
        chat = Agent(model=Scripted(*steps), plugins=[plugin], callback_handler=None)
        chat("Lunch with Anna at noon")
        return chat.model.names[1], chat.messages

    lunch = [search("book a table")]
    assert names(lunch)[0] == ["search_tools"]
    pairs = lessons(names(lunch, [search("add event")], [("create_event", {"starts": "noon"})])[1], "search_tools")
    assert pairs == [("add event", "create_event"), ("book a table", "create_event")]
    for pair in pairs:
        plugin.learn(*pair)
    assert names(lunch)[0] == ["search_tools", "create_event"]
