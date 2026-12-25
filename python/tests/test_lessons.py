import json
from pathlib import Path

import pytest
from toolcue import Index, lessons

CHATS = json.loads((Path(__file__).parents[2] / "tests" / "chats.json").read_text(encoding="utf-8"))


class Record:
    """A message or a part of it as the object of an SDK, not a dictionary."""

    def __init__(self, fields):
        vars(self).update({name: record(value) for name, value in fields.items()})

    def __repr__(self):
        return f"Record({vars(self)})"


def record(value):
    if isinstance(value, list):
        return [record(part) for part in value]
    return Record(value) if isinstance(value, dict) and ("type" in value or "role" in value or "name" in value) else value


@pytest.mark.parametrize("chat", CHATS, ids=[chat["about"] for chat in CHATS])
def test_finds_the_lessons_of_a_chat(chat):
    expected = [tuple(lesson) for lesson in chat["lessons"]]
    assert lessons(chat["messages"], chat.get("search")) == expected


def test_reads_objects_like_dictionaries():
    for chat in CHATS[:3]:
        expected = [tuple(lesson) for lesson in chat["lessons"]]
        assert lessons(iter(record(chat["messages"])), search=chat["search"]) == expected


def test_a_first_try_finds_the_tool_the_next_time():
    index = Index()
    index.add([{"name": "create_event", "description": "Add an event to the calendar."}, {"name": "ping"}])
    assert index.search("book a table tonight") == []
    tries = next(chat for chat in CHATS if chat["about"].startswith("Searches that led to no call"))
    for request, name in lessons(tries["messages"], search="search_tools"):
        assert index.learn(request, name)
    assert index.search("book a table tonight")[0].name == "create_event"
