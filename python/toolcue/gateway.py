"""An MCP server that puts all your MCP servers behind two tools: `search_tools` and `call_tool`.

    uvx --python 3.13 "toolcue[mcp]" servers.json lessons.jsonl

`servers.json` has the format that most MCP clients share:

    {
      "mcpServers": {
        "files": {"command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]},
        "docs": {"url": "https://example.com/mcp", "headers": {"Authorization": "Bearer ${DOCS_TOKEN}"}}
      }
    }

A server with `"disabled": true` stays off, and so do the tools in `"disabledTools"`. A remote
server that wants you to sign in opens your browser.

For popular servers, `toolcue` knows what agents search for to find each tool, so a search finds
the tool by these words too. The model does not see them. Your own can be in the file, as the
`"searches"` of `npx toolcue check`. Where agents often call a tool in a way that always fails, the
model also gets a hint.

The gateway learns from the calls: when a tool that a search showed did its work, later searches
with the same words find it. `lessons.jsonl` keeps this for the next start. It holds what the
model searched for, one line for each call. Without a file, the gateway forgets it all at the end.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sys
import webbrowser
from collections import deque
from collections.abc import AsyncIterator, Iterable, Mapping, Sequence
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from . import HOW_TO_SEARCH, Index, __version__
from ._known import known
from ._rank import read_lessons, write_lesson

try:
    import anyio
    import httpx2
    from mcp import Client, ConnectionClosedError, MCPError, SessionNotFoundError, StdioServerParameters, types
    from mcp.client.oauth import BrowserAuth, FileOAuthStore
    from mcp.client.sse import sse_client
    from mcp.client.streamable_http import streamable_http_client
    from mcp.client.subscriptions import ListenNotSupportedError, SubscriptionLost
    from mcp.server import Server
    from mcp.server.stdio import stdio_server
except ImportError as error:
    raise SystemExit(
        'The gateway needs "toolcue[mcp]" and Python 3.11 or newer, as in: '
        f'uvx --python 3.13 "toolcue[mcp]" servers.json ({error})'
    ) from None

DEFAULT_LIMIT = 5
MAX_LIMIT = 20
# How many tools to add because they give ids or names that the found ones need.
SUPPLIERS = 3
# How many of the last searches a call can belong to.
SEARCHES = 20
# How long the first searches and calls wait for a server, in seconds.
PATIENCE = 20
# How long to leave a server alone that did not start, in seconds.
PAUSE = 30
# Tells a gateway that a gateway has started it, as when its own entry is in `servers.json`.
NESTED = "TOOLCUE_GATEWAY"
# An environment variable in `servers.json`: `${NAME}`, `${env:NAME}` or `${NAME:-default}`.
VARIABLE = re.compile(r"\$\{(?:env:)?(\w+)(?::-([^}]*))?\}")

Place = tuple[str, str]
Searches = Mapping[str, Sequence[str]]


class Upstream:
    """One of the servers, with its tools, and with a connection that is made again after it broke."""

    def __init__(self, name: str, settings: dict[str, Any], index: Index, searches: Searches) -> None:
        self.name = name
        self.tools: dict[str, dict[str, Any]] = {}
        self.client: Client | None = None
        self.problem = "still starting"
        self.settled = anyio.Event()
        """Whether there is a connection, or a try to make one has failed."""
        self._settings = settings
        self._index = index
        self._searches = searches
        self._hints: Mapping[str, Mapping[str, str]] = {}
        self._failed_at = 0.0
        self._wake = anyio.Event()

    async def run(self) -> None:
        while True:
            try:
                await self._stay_connected()
            except Exception as error:
                unset = dict.fromkeys(name for name, _ in VARIABLE.findall(json.dumps(self._settings)))
                hints = (f"the environment variable {name} is not set" for name in unset)
                self.problem = "; ".join([_reason(error), *hints])
                _log(f"{self.name}: {self.problem}")
                self._failed_at = anyio.current_time()
                self.settled.set()
                await self._sleep()

    async def connection(self) -> Client | None:
        """The connection, if there is one or if it comes soon."""
        self.retry()
        with anyio.move_on_after(PATIENCE):
            await self.settled.wait()
        return self.client

    def retry(self) -> None:
        """Starts a server again that has failed, but not too often."""
        if self.settled.is_set() and not self.client and anyio.current_time() - self._failed_at > PAUSE:
            self.settled = anyio.Event()
            self._wake.set()

    def lose(self, client: Client) -> None:
        """Notes that a connection broke."""
        if self.client is client:
            self.client = None
            self.settled = anyio.Event()
            self._wake.set()

    async def _stay_connected(self) -> None:
        """Ends when the connection breaks after it had worked."""
        worked = False
        try:
            async with self._connect() as client, anyio.create_task_group() as tasks:
                await self._load(client)
                self.client = client
                self.problem = "starting again"  # as soon as it has broken
                worked = True
                self.settled.set()
                tasks.start_soon(self._listen, client)
                while self.client:
                    await self._sleep()
                    try:
                        if self.client:
                            await self._load(client)
                    except MCPError as error:
                        _log(f"{self.name}: its new tools could not be read: {error}")
                tasks.cancel_scope.cancel()
        except Exception:
            if not worked:
                raise
        finally:
            if self.client:
                self.client = None
                self.settled = anyio.Event()

    def _connect(self) -> Client:
        settings = self._settings
        if settings.get("command"):
            env = {**(settings.get("env") or {}), NESTED: "1"}
            server: Any = StdioServerParameters(
                command=settings["command"], args=settings.get("args") or [], env=env, cwd=settings.get("cwd")
            )
        else:
            server = self._remote(settings["url"], settings.get("headers") or {})
        return Client(
            server,
            message_handler=self._on_message,
            client_info=types.Implementation(name="toolcue", version=__version__),
            validate_tool_results=False,
        )

    @asynccontextmanager
    async def _remote(self, url: str, headers: dict[str, str]) -> AsyncIterator[Any]:
        auth = None
        if not any(header.lower() == "authorization" for header in headers):
            store = FileOAuthStore(Path.home() / ".toolcue", encryption_key=None)
            auth = BrowserAuth("toolcue", store=store, open_url=self._sign_in)
        if self._settings.get("type") == "sse" or url.endswith("/sse"):
            async with sse_client(url, headers=headers, auth=auth) as streams:
                yield streams
            return
        async with httpx2.AsyncClient(headers=headers, auth=auth, timeout=httpx2.Timeout(30, read=300)) as http:
            async with streamable_http_client(url, http_client=http, keep_open_on_network_error=True) as streams:
                yield streams

    async def _sign_in(self, url: str) -> None:
        self.problem = f"waiting for the user to sign in, in the browser or at {url}"
        _log(f"{self.name}: {self.problem}")
        await anyio.to_thread.run_sync(webbrowser.open, url)

    async def _load(self, client: Client) -> None:
        listed, cursor = [], None
        while True:
            page = await client.list_tools(cursor=cursor, cache_mode="refresh")
            listed += page.tools
            if page.next_cursor in (None, "", cursor):
                break
            cursor = page.next_cursor
        off = set(self._settings.get("disabledTools") or ())
        self.tools = {
            tool.name: tool.model_dump(mode="json", by_alias=True, exclude_none=True)
            for tool in listed
            if tool.name not in off
        }
        # Also the disabled tools say which server it is.
        popular = known(f"{self.name} {client.server_info.name}", [tool.name for tool in listed])
        self._hints = popular.get("hints", {})
        self._index.remove_server(self.name)
        searches = popular.get("searches", {})
        self._index.add([self._findable(tool, searches) for tool in self.tools.values()], self.name)

    def _findable(self, tool: dict[str, Any], popular: Searches) -> dict[str, Any]:
        """The tool as the index gets it, with the searches that are for it."""
        name = tool["name"]
        own = [self._searches[key] for key in (name, f"{self.name}/{name}") if key in self._searches]
        searches = [text for texts in own or [popular.get(name, ())] for text in texts]
        return {**tool, "description": "\n".join([tool.get("description", ""), *searches])}

    def definition(self, name: str) -> dict[str, Any]:
        """The tool as the model gets it, with what helps if agents often call it in a wrong way."""
        tool = _for_model(self.tools[name])
        if hints := self._hints.get(name):
            hint = f"Learned from calls that failed: {'; '.join(hints.values())}."
            tool["description"] = "\n".join(filter(None, [tool.get("description"), hint]))
        return tool

    async def _on_message(self, message: Any) -> None:
        """A server of a protocol version before 2026-07-28 says here that its tools changed."""
        if isinstance(message, types.ToolListChangedNotification):
            self._wake.set()

    async def _listen(self, client: Client) -> None:
        """A server of a newer version says so only to those who listen."""
        while True:
            try:
                async with client.listen(tools_list_changed=True) as changes:
                    self._wake.set()  # Nobody tells what changed before.
                    async for _ in changes:
                        self._wake.set()
                return
            except SubscriptionLost:
                await anyio.sleep(PAUSE)
            except (ListenNotSupportedError, MCPError, TimeoutError):
                return

    async def _sleep(self) -> None:
        await self._wake.wait()
        self._wake = anyio.Event()


class Memory:
    """What the last searches asked and showed. One client talks to the gateway."""

    def __init__(self, index: Index, file: Path | None) -> None:
        self._index = index
        self._file = file
        # Searches that found nothing. The model tries other words next.
        self._tries: list[str] = []
        self._searches: deque[tuple[list[str], set[Place]]] = deque(maxlen=SEARCHES)
        for lesson in read_lessons(file) if file else ():
            index.learn(*lesson)

    def searched(self, request: str, shown: Iterable[Place]) -> None:
        self._tries.append(request)
        if shown := set(shown):
            self._searches.appendleft((self._tries, shown))
            self._tries = []

    def called(self, server: str, name: str) -> None:
        """The latest search that showed this tool was right, and so were the tries before it."""
        self._tries = []
        requests, shown = next((s for s in self._searches if (server, name) in s[1]), ((), set()))
        shown.discard((server, name))  # The next call of it says nothing new.
        for request in requests:
            self._index.learn(request, name, server)
            try:
                if self._file:
                    write_lesson(self._file, request, name, server)
            except OSError as error:  # The tool did its work, so this must not look like a failure.
                _log(f"a lesson was not saved: {error}")


class Gateway:
    def __init__(
        self, servers: dict[str, dict[str, Any]], lessons: Path | None = None, searches: Searches | None = None
    ) -> None:
        self._index = Index()
        self._servers = {
            name: Upstream(name, settings, self._index, searches or {}) for name, settings in servers.items()
        }
        self._memory = Memory(self._index, lessons)
        self._patient_until = 0.0
        self.tools = [types.Tool.model_validate(tool) for tool in _tools(self._servers)]

    @asynccontextmanager
    async def connected(self, patience: float = PATIENCE) -> AsyncIterator[None]:
        self._patient_until = anyio.current_time() + patience
        async with anyio.create_task_group() as tasks:
            for server in self._servers.values():
                tasks.start_soon(server.run)
            yield
            tasks.cancel_scope.cancel()

    async def ready(self) -> None:
        """Waits for the servers, but not for long when one takes its time."""
        with anyio.move_on_at(self._patient_until):
            for server in self._servers.values():
                await server.settled.wait()

    def summary(self) -> str:
        tools = [tool for server in self._servers.values() for tool in server.tools.values()]
        missing = [server.name for server in self._servers.values() if not server.client]
        without = f" (without {', '.join(missing)})" if missing else ""
        size = lambda tools: f"{sum(len(_json(_for_model(tool)).encode()) for tool in tools) / 1000:.1f} KB"
        return (
            f"{len(tools)} tools from {len(self._servers) - len(missing)} of {len(self._servers)} servers{without}. "
            f"The model starts with {size(_tools(self._servers))} of definitions instead of {size(tools)}."
        )

    async def search(self, query: str | list[str], limit: int = DEFAULT_LIMIT) -> dict[str, Any]:
        await self.ready()
        for server in self._servers.values():
            server.retry()
        hits = self._index.search_all(query, max(1, min(limit, MAX_LIMIT)))
        definition = lambda tool: self._servers[tool.server].definition(tool.name)
        found = [{"server": hit.server, **definition(hit)} for hit in hits]
        for tool in self._index.suppliers(hits, SUPPLIERS):
            found.append({"server": tool.server, **definition(tool), "gives": tool.param})
        self._memory.searched(
            query if isinstance(query, str) else "\n".join(query), [(hit.server, hit.name) for hit in hits]
        )
        answer: dict[str, Any] = {"tools": found}
        if not found:
            answer["note"] = "No tool shares a word with this search. Try other words."
        if missing := {server.name: server.problem for server in self._servers.values() if not server.client}:
            answer["missing servers"] = missing
        return answer

    async def call(
        self, server: str, name: str, arguments: dict[str, Any] | None = None, progress: Any = None
    ) -> types.CallToolResult:
        upstream = self._servers.get(server)
        client = await upstream.connection() if upstream else None
        if not upstream or name not in upstream.tools:
            return _failure(f"There is no tool {name!r} on a server {server!r}. Find tools with search_tools.")
        try:
            if not client:
                return _failure(f"The server {server!r} cannot be reached: {upstream.problem}")
            try:
                result = await client.call_tool(name, arguments, progress_callback=progress)
            except SessionNotFoundError:  # The server forgot this client, and did not look at the call.
                upstream.lose(client)
                client = await upstream.connection() or client
                result = await client.call_tool(name, arguments, progress_callback=progress)
        except ConnectionClosedError as error:
            upstream.lose(client)
            return _failure(f"The connection to {server!r} broke. Whether the call did its work is unknown: {error}")
        except Exception as error:
            return _failure(f"The server {server!r} answered with an error: {_reason(error)}")
        if not result.is_error:
            self._memory.called(server, name)
        return result

    async def _list_tools(self, _context: Any, _params: Any) -> types.ListToolsResult:
        return types.ListToolsResult(tools=self.tools)

    async def _call_tool(self, context: Any, params: types.CallToolRequestParams) -> types.CallToolResult:
        asked = params.arguments or {}
        try:
            if params.name == "search_tools" and asked.get("query"):
                answer = await self.search(asked["query"], int(asked.get("limit") or DEFAULT_LIMIT))
                return types.CallToolResult(content=[types.TextContent(text=_json(answer))])
            if params.name == "call_tool" and asked.get("name"):
                arguments = asked.get("arguments")
                if isinstance(arguments, str):  # Some models write the arguments as text.
                    arguments = json.loads(arguments or "{}")
                report = context.session.report_progress
                return await self.call(asked.get("server", ""), asked["name"], arguments, report)
        except (ValueError, TypeError) as error:
            return _failure(f"The arguments of {params.name} are wrong: {error}")
        return _failure('Use search_tools with a "query", or call_tool with a "server" and a "name".')

    async def serve(self) -> None:
        server = Server(
            "toolcue",
            version=__version__,
            instructions=_about(self._servers),
            on_list_tools=self._list_tools,
            on_call_tool=self._call_tool,
        )
        async with stdio_server() as (read, write), self.connected(), anyio.create_task_group() as tasks:
            tasks.start_soon(self._report)
            await server.run(read, write, server.create_initialization_options())
            tasks.cancel_scope.cancel()

    async def _report(self) -> None:
        await self.ready()
        _log(self.summary())


def _about(servers: Iterable[str]) -> str:
    return (
        f"You can use the tools of these MCP servers: {', '.join(servers)}. They are not in your list "
        "of tools, so search for them before you say that something cannot be done."
    )


def _tools(servers: Iterable[str]) -> list[dict[str, Any]]:
    return [
        {
            "name": "search_tools",
            "description": f"Finds more tools by what they do. {_about(servers)} Returns the definitions, "
            "best first, and then tools that give ids or names which these need.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": HOW_TO_SEARCH},
                    "limit": {"type": "integer", "description": f"How many tools. {DEFAULT_LIMIT} by default."},
                },
                "required": ["query"],
            },
            "annotations": {"readOnlyHint": True, "openWorldHint": False},
        },
        {
            "name": "call_tool",
            "description": "Calls a tool that search_tools returned.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "server": {"type": "string", "description": "The server of the tool."},
                    "name": {"type": "string", "description": "The name of the tool."},
                    "arguments": {"type": "object", "description": "What the inputSchema of the tool asks for."},
                },
                "required": ["server", "name"],
            },
        },
    ]


def read_servers(path: Path) -> dict[str, dict[str, Any]]:
    """The servers of a configuration file, with the environment variables that it names."""
    config = _read(path)
    servers = config.get("mcpServers") or config.get("servers")
    if not isinstance(servers, dict):
        raise ValueError('there is no "mcpServers"')
    for name, server in servers.items():
        if not isinstance(server, dict) or not (server.get("command") or server.get("url")):
            raise ValueError(f'the server "{name}" has no "command" and no "url"')
    return {name: _filled(server) for name, server in servers.items() if not server.get("disabled")}


def read_searches(path: Path) -> dict[str, list[str]]:
    """What an agent may search for, by the name of the tool, if a configuration file says it."""
    searches = _read(path).get("searches") or {}
    are_texts = lambda own: isinstance(own, list) and all(isinstance(text, str) for text in own)
    if not isinstance(searches, dict) or not all(map(are_texts, searches.values())):
        raise ValueError('"searches" is not an object with a list of texts for each tool')
    return searches


def _read(path: Path) -> dict[str, Any]:
    config = json.loads(path.read_text(encoding="utf-8-sig"))  # Some editors on Windows put a mark first.
    return config if isinstance(config, dict) else {}


def _filled(value: Any) -> Any:
    """Puts in the environment variables. One that is not set stays as it is."""
    if isinstance(value, dict):
        return {key: _filled(inner) for key, inner in value.items()}
    if isinstance(value, list):
        return [_filled(inner) for inner in value]
    if isinstance(value, str):
        return VARIABLE.sub(
            lambda found: os.environ.get(found[1], found[0] if found[2] is None else found[2]), value
        )
    return value


def _for_model(tool: dict[str, Any]) -> dict[str, Any]:
    """What a client shows the model of a definition."""
    return {key: tool[key] for key in ("name", "description", "inputSchema") if key in tool}


def _failure(text: str) -> types.CallToolResult:
    return types.CallToolResult(content=[types.TextContent(text=text)], is_error=True)


def _reason(error: BaseException) -> str:
    while isinstance(error, BaseExceptionGroup):
        error = error.exceptions[0]
    return str(error) or type(error).__name__


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _log(text: str) -> None:
    print(f"toolcue: {text}", file=sys.stderr, flush=True)


async def _try(gateway: Gateway, query: str) -> None:
    async with gateway.connected(patience=120):  # `npx` may have to install a server first.
        answer = await gateway.search(query)
        if "note" in answer:
            print(answer["note"])
        for tool in answer["tools"]:
            about = tool.get("description", "").strip().split("\n")[0]
            gives = f" (gives {tool['gives']})" if "gives" in tool else ""
            print(f"{tool['server']}: {tool['name']}{gives}: {about}")
        _log(gateway.summary())


def main() -> None:
    if sys.argv[1:2] in (["check"], ["wrap"]):
        raise SystemExit(f"toolcue: this is in the npm package: npx toolcue {sys.argv[1]}")
    about = "An MCP server that puts all your MCP servers behind two tools: search_tools and call_tool."
    parser = argparse.ArgumentParser(prog="toolcue", description=about)
    parser.add_argument("servers", type=Path, help='a JSON file with "mcpServers"')
    parser.add_argument("lessons", type=Path, nargs="?", help="a file that keeps what the gateway learns")
    parser.add_argument("--search", metavar="WORDS", help="print what a search finds, and stop")
    parser.add_argument("--version", action="version", version=__version__)
    arguments = parser.parse_args()
    if NESTED in os.environ:
        raise SystemExit("toolcue: a gateway does not start another one")
    logging.getLogger("mcp").setLevel(logging.CRITICAL)  # The gateway says itself what goes wrong.
    try:
        gateway = Gateway(
            read_servers(arguments.servers), arguments.lessons, read_searches(arguments.servers)
        )
    except (OSError, ValueError) as error:
        raise SystemExit(f"toolcue: {arguments.servers}: {error}") from None
    try:
        anyio.run(_try, gateway, arguments.search) if arguments.search else anyio.run(gateway.serve)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
