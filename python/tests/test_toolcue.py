import threading
from importlib.metadata import version

import pytest
import toolcue
from toolcue import Index

TOOLS = [
    {
        "name": "create_event",
        "description": "Add an event to the calendar.",
        "inputSchema": {
            "type": "object",
            "properties": {"start_time": {"type": "string", "description": "When it starts"}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "sendEmail",
            "description": "Send a message.",
            "parameters": {
                "type": "object",
                "properties": {"priority": {"type": "string", "enum": ["urgent", "normal"]}},
            },
        },
    },
]


@pytest.fixture
def index():
    index = Index()
    assert index.add(TOOLS, server="office") == 2
    return index


def test_finds_tools_in_every_format(index):
    assert index.search("calendar event")[0].name == "create_event"
    assert index.search("urgent")[0].name == "sendEmail"
    assert index.search("email", limit=1)[0].server == "office"
    assert index.search("quantum") == []


def test_exact_names_come_first(index):
    hit = index.search("mcp__office__create_event", limit=1)[0]
    assert hit.exact and hit.name == "create_event"
    assert repr(hit).startswith('Hit(name="create_event", server="office"')


def test_accepts_one_tool_and_a_tools_list_result():
    index = Index()
    assert index.add(TOOLS[0]) == 1
    assert index.add({"tools": TOOLS}, server="again") == 2
    assert len(index) == 3
    assert repr(index) == "Index(3 tools)"


def test_accepts_the_objects_of_the_mcp_sdk():
    types = pytest.importorskip("mcp.types")
    tools = [types.Tool.model_validate(TOOLS[0])]
    index = Index()
    assert index.add(types.ListToolsResult(tools=tools), server="calendar") == 1
    assert index.add(tools, server="again") == 1
    assert index.add(tools[0]) == 1
    assert index.explain("start", "create_event")[0][1] == "param_name"


def test_removes_tools(index):
    assert index.remove("create_event", server="office")
    assert not index.remove("create_event", server="office")
    assert index.remove_server("office") == 1
    assert len(index) == 0


def test_filter(index):
    allowed = lambda hit: hit.name != "create_event"
    assert index.search("event", allowed=allowed) == []
    with pytest.raises(ZeroDivisionError):
        index.search("event", allowed=lambda hit: 1 / 0)


def test_explains(index):
    word, part, share = index.explain("email", "sendEmail", server="office")[0]
    assert (word, part) == ("email", "name") and share > 0


def test_bad_input_is_a_clear_error():
    index = Index()
    with pytest.raises(ValueError, match="position 0 has no name"):
        index.add([{"description": "nameless"}])
    with pytest.raises(ValueError, match="expected a tool"):
        index.add("text")
    with pytest.raises(TypeError, match="cannot read object as a tool"):
        index.add([{"name": object()}])
    assert len(index) == 0


def test_threads(index):
    failures = []

    def work():
        for _ in range(200):
            if index.search("calendar", limit=1)[0].name != "create_event":
                failures.append(1)

    threads = [threading.Thread(target=work) for _ in range(4)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert not failures


def test_version():
    assert toolcue.__version__ == version("toolcue")
