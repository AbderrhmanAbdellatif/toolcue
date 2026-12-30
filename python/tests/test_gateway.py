import json
import os
import re
import subprocess
import sys
from datetime import date

import pytest

pytest.importorskip("mcp.client.oauth", exc_type=ImportError)

import anyio
from mcp import Client, StdioServerParameters

from toolcue import HOW_TO_SEARCH, gateway
from toolcue._known import known
from toolcue.gateway import Gateway, read_servers

OFFICE = '''
import os
from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError

mcp = MCPServer("office")

@mcp.tool()
def create_event(title: str) -> str:
    """Add an event to the calendar."""
    return f"created {title}"

@mcp.tool()
def list_channels() -> str:
    """Show all rooms."""
    return "general"

@mcp.tool()
def send_message(channel_id: str, text: str) -> str:
    """Send a message."""
    return f"sent to {channel_id}"

@mcp.tool()
async def count(to: int, ctx: Context) -> str:
    """Count slowly."""
    for number in range(to):
        await ctx.report_progress(number + 1, to)
    return "done"

@mcp.tool()
def fail() -> str:
    """Go wrong."""
    raise ToolError("it went wrong")

@mcp.tool()
def crash() -> str:
    """Stop at once."""
    os._exit(1)

@mcp.tool()
async def install(ctx: Context) -> str:
    """Add a skill."""
    def paint(color: str) -> str:
        """Color a wall."""
        return color
    mcp.add_tool(paint)
    await ctx.notify_tools_changed()
    return "installed"

@mcp.tool()
def secret() -> str:
    """Tell the secret."""
    return os.environ.get("SECRET", "none")

mcp.run()
'''


@pytest.fixture
def office(tmp_path):
    program = tmp_path / "office.py"
    program.write_text(OFFICE, encoding="utf-8")
    return {"command": sys.executable, "args": [str(program)]}


def run(servers, talk, lessons=None, searches=None):
    async def main():
        with anyio.fail_after(60):
            connected = Gateway(servers, lessons, searches)
            async with connected.connected():
                return await talk(connected)

    return anyio.run(main)


def names(answer):
    return [(tool["server"], tool["name"]) for tool in answer["tools"]]


def text(result):
    return result.content[0].text


def test_finds_a_tool_and_calls_it(office):
    async def talk(tools):
        answer = await tools.search("calendar")
        [event] = answer["tools"]
        assert (event["server"], event["name"]) == ("office", "create_event")
        assert event["inputSchema"]["properties"]["title"]["type"] == "string"
        assert "missing servers" not in answer
        result = await tools.call("office", "create_event", {"title": "lunch"})
        assert text(result) == "created lunch" and result.structured_content == {"result": "created lunch"}

    run({"office": office}, talk)


def test_finds_a_tool_by_searches_that_the_model_does_not_see(office):
    async def talk(tools):
        for query, name in (("meeting", "create_event"), ("where can I write", "list_channels")):
            [tool] = (await tools.search(query))["tools"]
            assert tool["name"] == name and query not in tool["description"]

    searches = {"create_event": ["book a meeting"], "office/list_channels": ["where to write"], "gone": ["write"]}
    run({"office": office}, talk, searches=searches)


def with_tools(server, *names):
    """The server, but with tools of these names."""
    program = server["args"][0]
    with open(program, encoding="utf-8") as file:
        content = file.read()
    tools = "".join(f'@mcp.tool()\ndef {name}() -> str:\n    """Run it."""\n\n' for name in names)
    with open(program, "w", encoding="utf-8") as file:
        file.write(re.sub(r"@mcp\.tool\(\).*(?=mcp\.run)", lambda _: tools, content, flags=re.DOTALL))


def test_knows_what_agents_search_for_in_popular_servers(office):
    with_tools(office, "git_add", "git_commit", "git_diff", "git_log", "git_status")

    async def talk(tools):
        found = (await tools.search("uncommitted changes"))["tools"]
        assert [(tool["name"], tool["description"]) for tool in found[:1]] == [expected]

    expected = ("git_status", "Run it.")
    run({"office": office}, talk)
    # What the file says takes the place of it.
    expected = ("git_log", "Run it.")
    run({"office": office}, talk, searches={"git_status": [], "office/git_log": ["uncommitted changes"]})


def test_tells_the_model_which_calls_always_fail(office):
    with_tools(office, "read_text_file", "write_file", "edit_file", "list_directory", "move_file")

    async def talk(tools):
        found = (await tools.search(["read text file", "write file"]))["tools"]
        assert {tool["name"]: tool["description"] for tool in found[:2]} == {
            "read_text_file": "Run it.\nLearned from calls that failed: never give `head` and `tail` together.",
            "write_file": "Run it.",
        }

    run({"files": office}, talk)


def test_recognizes_popular_servers_by_their_tools():
    names = ["git_status", "git_log", "git_diff", "git_add", "git_commit"]
    assert known("", names)["searches"]["git_log"] and known("", [*names, *"abcde"])["searches"]["git_log"]
    assert not known("", [*names, *"abcdef"]) and not known("", names[1:])
    # Many servers have these two.
    assert not known("", ["search", "fetch"]) and not known("", ["fetch"]) and not known("", [])
    assert known("mcp-fetch", ["fetch"])["searches"]["fetch"]


def test_brings_the_tools_that_give_the_ids(office):
    async def talk(tools):
        found = (await tools.search("message the team", limit=1))["tools"]
        assert [(tool["name"], tool.get("gives")) for tool in found] == [
            ("send_message", None),
            ("list_channels", "channel_id"),
        ]

    run({"office": office}, talk)


def test_errors_tell_the_model_what_to_do(office):
    async def talk(tools):
        assert (await tools.search("quantum"))["note"].endswith("Try other words.")
        for server, name in (("office", "nothing"), ("nowhere", "create_event")):
            result = await tools.call(server, name)
            assert result.is_error and "search_tools" in text(result)
        failed = await tools.call("office", "fail")
        assert failed.is_error and "it went wrong" in text(failed)

    run({"office": office}, talk)


def test_works_without_a_server_that_does_not_start(office):
    async def talk(tools):
        answer = await tools.search("calendar")
        assert names(answer) == [("office", "create_event")]
        assert list(answer["missing servers"]) == ["broken"]
        assert "from 1 of 2 servers" in tools.summary()
        # Its tools may well be there later, so this is no tool that does not exist.
        lost = await tools.call("broken", "read_file")
        assert lost.is_error and "cannot be reached" in text(lost)

    run({"broken": {"command": "/no/such/program"}, "office": office}, talk)


def test_says_which_variable_is_not_set(monkeypatch):
    monkeypatch.delenv("NOTHING", raising=False)

    async def talk(tools):
        answer = await tools.search("calendar")
        assert answer["missing servers"]["docs"].endswith("variable NOTHING is not set")
        assert answer["note"] == "None of the servers is there now."

    run({"docs": {"command": "${NOTHING}/docs", "args": ["${NOTHING}"]}}, talk)


def test_connects_again_when_a_server_stopped(office):
    async def talk(tools):
        await tools.ready()
        broke = await tools.call("office", "crash")
        assert broke.is_error and "unknown" in text(broke)
        assert text(await tools.call("office", "create_event", {"title": "lunch"})) == "created lunch"

    run({"office": office}, talk)


def test_starts_a_server_later_that_did_not_start_at_first(office, monkeypatch, tmp_path):
    monkeypatch.setattr(gateway, "PAUSE", 0)
    program = tmp_path / "later.py"
    program.write_text("raise SystemExit(1)", encoding="utf-8")

    async def talk(tools):
        assert "later" in (await tools.search("calendar"))["missing servers"]
        program.write_text(OFFICE, encoding="utf-8")
        await tools.search("calendar")
        assert text(await tools.call("later", "create_event", {"title": "lunch"})) == "created lunch"

    run({"later": {**office, "args": [str(program)]}}, talk)


def test_sees_new_tools(office):
    async def talk(tools):
        assert names(await tools.search("wall color")) == []
        await tools.call("office", "install")
        while not names(await tools.search("wall color")):
            await anyio.sleep(0.05)
        assert text(await tools.call("office", "paint", {"color": "red"})) == "red"

    run({"office": office}, talk)


def test_disabled_tools_stay_off(office):
    async def talk(tools):
        assert names(await tools.search("calendar")) == []
        assert (await tools.call("office", "create_event", {"title": "lunch"})).is_error

    run({"office": {**office, "disabledTools": ["create_event"]}}, talk)


def test_learns_from_the_calls_and_keeps_it(office, tmp_path):
    file = tmp_path / "lessons.jsonl"

    async def talk(tools):
        assert names(await tools.search("book a table")) == []
        await tools.search("calendar, dinner")
        await tools.call("office", "fail")
        await tools.call("office", "create_event", {"title": "dinner"})
        await tools.call("office", "create_event", {"title": "again"})
        assert names(await tools.search("table for two")) == [("office", "create_event")]

    run({"office": office}, talk, file)
    lines = [json.loads(line) for line in file.read_text(encoding="utf-8").splitlines()]
    event = {"server": "office", "name": "create_event", "day": date.today().isoformat()}
    assert lines == [{"request": "book a table", **event}, {"request": "calendar, dinner", **event}]

    async def next_day(tools):
        assert names(await tools.search("table for two")) == [("office", "create_event")]

    with file.open("a", encoding="utf-8") as cut:
        cut.write('{"request": "a line that was c')
    run({"office": office}, next_day, file)


def test_a_lesson_that_cannot_be_saved_does_no_harm(office, tmp_path, capsys):
    async def talk(tools):
        await tools.search("calendar")
        assert text(await tools.call("office", "create_event", {"title": "lunch"})) == "created lunch"

    run({"office": office}, talk, tmp_path / "nowhere" / "lessons.jsonl")
    assert "a lesson was not saved" in capsys.readouterr().err


def start(tmp_path, servers, *more):
    config = tmp_path / "servers.json"
    config.write_text(json.dumps({"mcpServers": servers}), encoding="utf-8")
    return [sys.executable, "-m", "toolcue.gateway", str(config), *more]


@pytest.mark.parametrize("mode", ["auto", "legacy"])
def test_is_an_mcp_server(office, tmp_path, mode):
    command, *arguments = start(tmp_path, {"office": office}, "--audit", str(tmp_path / "calls.jsonl"))

    async def talk():
        progress = []

        async def note(*step):
            progress.append(step[:2])

        async with Client(StdioServerParameters(command=command, args=arguments), mode=mode) as client:
            assert "office" in client.instructions
            search, call = (await client.list_tools()).tools
            assert search.input_schema["properties"]["query"]["description"] == HOW_TO_SEARCH
            assert "office" in search.description
            answer = json.loads(text(await client.call_tool(search.name, {"query": "calendar"})))
            assert names(answer) == [("office", "create_event")]
            event = {"server": "office", "name": "create_event", "arguments": '{"title": "lunch"}'}
            assert text(await client.call_tool(call.name, event)) == "created lunch"
            count = {"server": "office", "name": "count", "arguments": {"to": 3}}
            assert text(await client.call_tool(call.name, count, progress_callback=note)) == "done"
            assert progress == [(1, 3), (2, 3), (3, 3)]
            for name, wrong in ((search.name, {}), (search.name, {"query": "a", "limit": "b"}), (call.name, {})):
                assert (await client.call_tool(name, wrong)).is_error
            for wrong in ("{", "[1, 2]", [1, 2], "7"):
                failed = await client.call_tool(call.name, {**event, "arguments": wrong})
                assert failed.is_error and "are wrong" in text(failed)

    anyio.run(talk)


def test_a_search_from_the_command_line(office, tmp_path):
    command = start(tmp_path, {"office": office}, "--search", "calendar")
    done = subprocess.run(command, capture_output=True, encoding="utf-8", timeout=60, check=True)
    assert done.stdout == "office: create_event: Add an event to the calendar.\n"
    assert "8 tools from 1 of 1 servers" in done.stderr


def test_a_terminal_without_the_right_letters(office, tmp_path):
    program = tmp_path / "office.py"
    program.write_text(OFFICE.replace("Add an event to the calendar.", "Add an event → calendar."), encoding="utf-8")
    command = start(tmp_path, {"office": office}, "--search", "calendar")
    ascii_only = {**os.environ, "PYTHONIOENCODING": "ascii"}
    done = subprocess.run(command, capture_output=True, encoding="ascii", timeout=60, env=ascii_only)
    assert (done.returncode, done.stdout) == (0, "office: create_event: Add an event \\u2192 calendar.\n")


def test_reads_the_searches_in_the_file(office, tmp_path):
    command = start(tmp_path, {"office": office}, "--search", "meeting")
    file = tmp_path / "servers.json"
    searches = {"create_event": ["book a meeting"]}
    file.write_text(json.dumps({**json.loads(file.read_text()), "searches": searches}), encoding="utf-8")
    done = subprocess.run(command, capture_output=True, encoding="utf-8", timeout=60, check=True)
    assert done.stdout == "office: create_event: Add an event to the calendar.\n"


def test_does_not_start_itself(tmp_path):
    command, *arguments = start(tmp_path, {})
    tmp_path.joinpath("servers.json").write_text(
        json.dumps({"mcpServers": {"self": {"command": command, "args": arguments}}}), encoding="utf-8"
    )
    done = subprocess.run([command, *arguments, "--search", "a"], capture_output=True, encoding="utf-8", timeout=60)
    assert "from 0 of 1 servers" in done.stderr
    assert "a gateway does not start another one" in done.stderr


@pytest.mark.parametrize("command", ["check", "wrap"])
def test_says_where_the_other_commands_are(command):
    gateway = [sys.executable, "-m", "toolcue.gateway", command, "toolcue.json"]
    done = subprocess.run(gateway, capture_output=True, encoding="utf-8", timeout=60)
    assert done.returncode == 1 and f"npx toolcue {command}" in done.stderr


def test_reads_the_files_of_other_clients(tmp_path, monkeypatch):
    monkeypatch.setenv("TOKEN", "t")
    monkeypatch.delenv("NOTHING", raising=False)
    file = tmp_path / "mcp.json"
    servers = {
        "docs": {"url": "https://a.example", "headers": {"Authorization": "Bearer ${TOKEN}"}},
        "files": {"command": "npx", "args": ["${env:TOKEN}", "${NOTHING:-/tmp}", "${NOTHING}", "$HOME"]},
        "off": {"command": "npx", "disabled": True},
    }
    for key, encoding in (("mcpServers", "utf-8"), ("servers", "utf-8-sig")):
        file.write_text(json.dumps({key: servers}), encoding=encoding)
        read = read_servers(file)
        assert list(read) == ["docs", "files"]
        assert read["docs"]["headers"]["Authorization"] == "Bearer t"
        assert read["files"]["args"] == ["t", "/tmp", "${NOTHING}", "$HOME"]


@pytest.mark.parametrize(
    "wrong",
    [
        "{",
        "[]",
        "{}",
        '{"mcpServers": {"a": {}}}',
        '{"mcpServers": {"a": 1}}',
        '{"mcpServers": {"a": {"command": "a"}}, "searches": {"b": "c"}}',
        '{"mcpServers": {"a": {"command": "a"}}, "searches": ["b"]}',
        None,
    ],
)
def test_says_what_is_wrong_with_the_file(tmp_path, wrong):
    file = tmp_path / "servers.json"
    if wrong is not None:
        file.write_text(wrong, encoding="utf-8")
    command = [sys.executable, "-m", "toolcue.gateway", str(file)]
    done = subprocess.run(command, capture_output=True, encoding="utf-8", timeout=60)
    assert done.returncode == 1 and done.stderr.startswith("toolcue: ") and "Traceback" not in done.stderr


def test_the_environment_reaches_only_the_server_that_names_it(office, monkeypatch):
    monkeypatch.setitem(os.environ, "SECRET", "s")

    async def talk(tools):
        await tools.ready()
        assert text(await tools.call("open", "secret")) == "s"
        assert text(await tools.call("closed", "secret")) == "none"

    run({"open": {**office, "env": {"SECRET": "s"}}, "closed": office}, talk)
