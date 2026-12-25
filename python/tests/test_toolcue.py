import ast
import inspect
import threading
from importlib.metadata import version
from itertools import product
from pathlib import Path

import pytest
import toolcue
from toolcue import HOW_TO_SEARCH, Index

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


CHAT = [
    {"name": "send_message", "inputSchema": {"properties": {"channel_id": {}, "text": {}}, "required": ["channel_id"]}},
    {"name": "list_channels", "inputSchema": {"properties": {"team_id": {}}, "required": ["team_id"]}},
    {"name": "list_teams"},
]


def test_supplies_what_the_hits_need():
    index = Index()
    index.add(CHAT, server="chat")
    hits = index.search("send")
    first, second = index.suppliers(hits)
    assert [hit.name for hit in hits] == ["send_message"]
    assert (first.name, first.server, first.param, first.needed_by) == (
        "list_channels",
        "chat",
        "channel_id",
        "send_message",
    )
    assert repr(second) == 'Supplier(name="list_teams", server="chat", param="team_id", needed_by="list_channels")'
    assert [tool.name for tool in index.suppliers([first])] == ["list_teams"]
    assert len(index.suppliers(hits, limit=1)) == 1
    assert index.suppliers(hits, limit=0) == index.suppliers([]) == []


def test_supplies_what_named_tools_need():
    index = Index()
    index.add(CHAT)
    names = lambda **options: [tool.name for tool in index.suppliers(["send_message", "gone"], **options)]
    assert names() == ["list_channels", "list_teams"]
    assert names(allowed=lambda hit: hit.name != "list_channels") == []
    with pytest.raises(ZeroDivisionError):
        names(allowed=lambda hit: 1 / 0)
    with pytest.raises(AttributeError):
        index.suppliers([1])
    with pytest.raises(TypeError):
        index.suppliers("send_message")


def test_learns_which_tool_answered(index):
    assert index.search("book a table for Friday") == []
    assert index.learn("book a table for two", "create_event", server="office")
    assert index.search("book a table for Friday")[0].name == "create_event"
    assert ("tabl", "request") in [reason[:2] for reason in index.explain("a table", "create_event", "office")]
    assert not index.learn("do it", "create_event", server="office")

    index.learn("tweet the news", "post")
    assert index.search("tweet this") == []
    index.add({"name": "post"})
    assert [hit.name for hit in index.search("tweet this")] == ["post"]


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


def test_the_type_hints_are_complete():
    """Editors and type checkers know only what the hints say, and nothing else compares them."""
    hints = ast.parse(Path(toolcue.__file__).with_name("_toolcue.pyi").read_text()).body
    classes = {part.name: part for part in hints if isinstance(part, ast.ClassDef)}
    constants = {part.target.id for part in hints if isinstance(part, ast.AnnAssign)}
    assert {*classes, *constants} - {"__version__"} == {name for name in vars(toolcue._toolcue) if name[0] != "_"}
    for name, hinted in classes.items():
        members = vars(getattr(toolcue, name))
        arguments = {part.name: [a.arg for a in part.args.args] for part in hinted.body}
        assert {m for m in arguments if m[0] != "_"} == {m for m in members if m[0] != "_"}
        for member in arguments:
            if member[0] != "_" and callable(members[member]):
                assert list(inspect.signature(members[member]).parameters) == arguments[member]


def test_version():
    assert toolcue.__version__ == version("toolcue")


def test_several_searches_each_get_their_tool():
    index = Index()
    index.add(
        [
            {"name": "get_forecast", "description": "Weather of the next days."},
            {"name": "send_message", "description": "Write to a person."},
            {"name": "list_messages", "description": "Show all messages."},
        ]
    )
    listed = index.search_all(["weather forecast", "send message"], limit=2)
    assert {hit.name for hit in listed} == {"get_forecast", "send_message"}
    assert all(0 < hit.score <= 1 for hit in listed)
    in_lines = index.search_all("1. weather forecast\n2. send message\n", limit=2)
    assert [(hit.name, hit.score) for hit in in_lines] == [(hit.name, hit.score) for hit in listed]
    others = index.search_all("message", allowed=lambda hit: hit.name != "send_message")
    assert [hit.name for hit in others] == ["list_messages"]
    assert index.search_all([]) == index.search_all("") == []
    with pytest.raises(TypeError):
        index.search_all([1])


def test_searches_of_one_word_work_together():
    parts = [("get", "set", "list"), ("user", "group", "role"), ("name", "photo", "email")]
    names = ["_".join(words) for words in product(*parts)]
    index = Index()
    index.add([{"name": name} for name in names])
    for name in names:
        assert index.search_all(name.split("_"))[0].name == name


def test_the_text_for_the_model():
    assert "each on its own line" in HOW_TO_SEARCH and len(HOW_TO_SEARCH.split()) < 60
