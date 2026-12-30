"""An MCP server that puts all your MCP servers behind two tools: `search_tools` and `call_tool`.

    uvx --python 3.13 "toolcue[mcp]" servers.json lessons.jsonl

`servers.json` has the format that most MCP clients share:

    {
      "mcpServers": {
        "files": {"command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]},
        "docs": {"url": "https://example.com/mcp", "headers": {"Authorization": "Bearer ${DOCS_TOKEN}"}}
      }
    }

A server with `"disabled": true` stays off, and so do the tools in `"disabledTools"`. With
`"enabledTools"` only these are on, and with `"readOnly": true` only those that say that they change
nothing. In both lists, `*` stands for any letters, as in `"get_*"`. What is off is not found, and a
call of it does not reach the server. A remote server that wants you to sign in opens your browser.

    uvx --python 3.13 "toolcue[mcp]" servers.json --lock tools.lock.json --accept
    uvx --python 3.13 "toolcue[mcp]" servers.json --lock tools.lock.json --audit calls.jsonl

The first command writes down how all tools are defined, for you to read. The second one then holds
back every tool that is new or defined in another way, until you accept it. `calls.jsonl` gets a
line for each search and call: when, which tool, and how it ended, but not what was in it. Together
with `--review`, it says which tools can change something and were never used, for you to turn off.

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
import time
import webbrowser
from collections import Counter, deque
from collections.abc import AsyncIterator, Callable, Iterable, Iterator, Mapping, Sequence
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from . import HOW_TO_SEARCH, Index, __version__
from ._guard import INVISIBLE, Audit, Lock, Policy, Secrets, is_open, reads, visible
from ._known import known
from ._rank import forget_lessons, read_lessons, write_lesson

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
# The tool that a client can allow for good, while it asks the user about each `call_tool`.
READING_TOOL = "call_reading_tool"
# How many tools to add because they give ids or names that the found ones need.
SUPPLIERS = 3
# How many tools of servers that are only guests come after the found ones.
GUESTS = 2
# How many of the last searches a call can belong to.
SEARCHES = 20
# How long the first searches and calls wait for a server, in seconds.
PATIENCE = 20
# How long to leave a server alone that did not start, in seconds.
PAUSE = 30
# A server that lists its tools without an end, or some of the size of a book, must not fill the
# memory. Among 18,000 public tools, the largest definition has 17,000 bytes.
MOST_PAGES = 100
MOST_TOOLS = 10_000
MOST_BYTES = 30_000_000
LARGEST_TOOL = 100_000
# Tells a gateway that a gateway has started it, as when its own entry is in `servers.json`.
NESTED = "TOOLCUE_GATEWAY"
# The variable with a secret of 32 letters or more, which encrypts the kept sign-ins.
TOKENS_KEY = "TOOLCUE_TOKENS_KEY"
# An environment variable in `servers.json`: `${NAME}`, `${env:NAME}` or `${NAME:-default}`.
VARIABLE = re.compile(r"\$\{(?:env:)?(\w+)(?::-([^}]*))?\}")

Place = tuple[str, str]
Searches = Mapping[str, Sequence[str]]
Listing = dict[str, dict[str, Any]]


class Upstream:
    """One of the servers, with its tools, and with a connection that is made again after it broke."""

    def __init__(
        self,
        name: str,
        settings: dict[str, Any],
        index: Index,
        guests: Index,
        searches: Searches,
        lock: Lock | None = None,
        variables: Mapping[str, str] | None = None,
    ) -> None:
        self.name = name
        self.tools: Listing = {}
        self.listed = False
        """Whether the server has ever said which tools it has."""
        self.off: set[str] = set()
        """The tools that the settings turn off."""
        self.held: Listing = {}
        """The tools that the user has not accepted as they are now."""
        self.accepted: Listing = {}
        """The others, as the server defines them."""
        self.client: Client | None = None
        self.problem = "still starting"
        self.settled = anyio.Event()
        """Whether there is a connection, or a try to make one has failed."""
        self._settings = settings
        guest = settings.get("guest", False)
        if not isinstance(guest, bool):
            raise ValueError('"guest" is not true or false')
        self.index = guests if guest else index
        self._searches = searches
        self._lock = lock
        self._policy = Policy(settings)
        self._secrets = Secrets(settings, variables)
        self._hints: Mapping[str, Mapping[str, str]] = {}
        self._failed_at = 0.0
        self._wake = anyio.Event()

    async def run(self) -> None:
        if is_open(self._settings.get("url") or ""):
            self._log("its address starts with http and not https, so others in the network can read what is sent")
        while True:
            try:
                await self._stay_connected()
            except Exception as error:
                unset = dict.fromkeys(name for name, _ in VARIABLE.findall(json.dumps(self._settings)))
                hints = (f"the environment variable {name} is not set" for name in unset)
                self.problem = "; ".join([self.reason(error), *hints])
                self._log(self.problem)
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

    def told(self, progress: Any) -> Any:
        """Passes on how far a call is, without the keys that the server may say there too."""
        clean = self._secrets.out_of_result
        return progress and (lambda done, total, message: progress(done, total, clean(message)))

    def reason(self, error: BaseException) -> str:
        """What went wrong, for the model and for the log, so without the secrets in the settings."""
        while isinstance(error, BaseExceptionGroup):
            error = error.exceptions[0]
        return self._secrets.out_of(str(error)) or type(error).__name__

    def without_keys(self, result: types.CallToolResult) -> types.CallToolResult:
        """A server knows its keys and may say them, as in an error with the address that it asked."""
        if not self._secrets.keys:
            return result
        said = result.model_dump(mode="json", by_alias=True, exclude_none=True)
        clean = self._secrets.out_of_result(said)
        if clean == said:
            return result
        self._log("a result had a key of the settings in it, which is taken out")
        return types.CallToolResult.model_validate(clean)

    def _log(self, text: str) -> None:
        _log(f"{self.name}: {text}")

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
                    start = anyio.current_time()
                    try:
                        if self.client:
                            await self._load(client)
                    except MCPError as error:
                        self._log(f"its new tools could not be read: {self.reason(error)}")
                    # A server that says without an end that its tools changed gets a tenth of the time.
                    await anyio.sleep(min(9 * (anyio.current_time() - start), 5))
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
            # Only this user can read the file. With a key, it is of no use to who gets a copy.
            store = FileOAuthStore(Path.home() / ".toolcue", encryption_key=os.environ.get(TOKENS_KEY) or None)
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
        self._log(self.problem)
        await anyio.to_thread.run_sync(webbrowser.open, url)

    async def _load(self, client: Client) -> None:
        listed = await self._listed(client)
        for name in self._policy.unknown(listed):
            self._log(f'the settings name a tool "{name}", which the server does not have')
        on = {name: tool for name, tool in listed.items() if self._policy.allows(tool)}
        self.off = listed.keys() - on.keys()
        fits = lambda tool: self._lock is None or self._lock.accepts(self.name, tool)
        self.accepted = {name: tool for name, tool in on.items() if fits(tool)}
        self.held = {name: tool for name, tool in on.items() if name not in self.accepted}
        if self.held:
            self._log(f"held back until you accept them: {', '.join(sorted(self.held))}")
        self.tools = {name: visible(tool) for name, tool in self.accepted.items()}
        if hiding := sorted(name for name, tool in self.tools.items() if tool != self.accepted[name]):
            self._log(f"has signs that nobody sees, which are taken out: {', '.join(hiding)}")
        # Also the disabled tools say which server it is.
        popular = known(f"{self.name} {client.server_info.name}", listed)
        self._hints = popular.get("hints", {})
        self.index.remove_server(self.name)
        searches = popular.get("searches", {})
        self.index.add([self._findable(tool, searches) for tool in self.tools.values()], self.name)
        self.listed = True

    async def _listed(self, client: Client) -> Listing:
        """What the server says about its tools, without those that no server needs."""
        tools: Listing = {}
        cursor, seen, filled = None, 0, 0
        for _ in range(MOST_PAGES):
            page = await client.list_tools(cursor=cursor, cache_mode="refresh")
            for tool in page.tools:
                if seen == MOST_TOOLS or filled > MOST_BYTES:
                    self._log(f"the tools after the first {seen} are left out, because they are too much")
                    return tools
                definition = tool.model_dump(mode="json", by_alias=True, exclude_none=True)
                size = len(_json(definition).encode())
                seen += 1
                if size > LARGEST_TOOL:
                    self._log(f"a tool with more than {LARGEST_TOOL} bytes is left out")
                elif INVISIBLE.search(tool.name + _json(visible(definition))):  # A call needs the names as they are.
                    self._log(
                        "a tool is left out, because its name or that of an argument has signs that nobody sees"
                    )
                else:
                    tools[tool.name] = definition
                    filled += size
            if page.next_cursor in (None, "", cursor):
                return tools
            cursor = page.next_cursor
        self._log(f"the tools after page {MOST_PAGES} are left out")
        return tools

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

    def __init__(self, learn: Callable[[str, str, str], None], file: Path | None) -> None:
        self._learn = learn
        self._file = file
        # Searches that found nothing. The model tries other words next.
        self._tries: list[str] = []
        self._searches: deque[tuple[list[str], set[Place]]] = deque(maxlen=SEARCHES)
        for lesson in read_lessons(file) if file else ():
            learn(*lesson)

    def searched(self, request: str, shown: Iterable[Place]) -> None:
        self._tries = [*self._tries, request][-SEARCHES:]
        if shown := set(shown):
            self._searches.appendleft((self._tries, shown))
            self._tries = []

    def called(self, server: str, name: str) -> None:
        """The latest search that showed this tool was right, and so were the tries before it."""
        self._tries = []
        requests, shown = next((s for s in self._searches if (server, name) in s[1]), ((), set()))
        shown.discard((server, name))  # The next call of it says nothing new.
        for request in requests:
            self._learn(request, name, server)
            try:
                if self._file:
                    write_lesson(self._file, request, name, server)
            except OSError as error:  # The tool did its work, so this must not look like a failure.
                _log(f"a lesson was not saved: {error}")


class Gateway:
    def __init__(
        self,
        servers: dict[str, dict[str, Any]],
        lessons: Path | None = None,
        searches: Searches | None = None,
        *,
        lock: Lock | None = None,
        audit: Audit | None = None,
        variables: Mapping[str, str] | None = None,
        reading_tool: bool = False,
    ) -> None:
        self._index = Index()
        # A server can write its definitions so that they fit every search, or that a word is worth
        # less. Guests are in an index of their own, so they change nothing for the other servers.
        self._guests = Index()
        self._servers: dict[str, Upstream] = {}
        for name, settings in servers.items():
            try:
                self._servers[name] = Upstream(
                    name, settings, self._index, self._guests, searches or {}, lock, variables
                )
            except ValueError as error:
                raise ValueError(f'the server "{name}": {error}') from None
        self._lock = lock
        self._audit = audit
        self._memory = Memory(self._learn, lessons)
        self._patient_until = 0.0
        self._reading_tool = reading_tool
        self._definitions = _tools(self._servers, reading_tool)
        self.tools = [types.Tool.model_validate(tool) for tool in self._definitions]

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
            f"The model starts with {size(self._definitions)} of definitions instead of {size(tools)}."
        )

    def accept(self) -> tuple[list[str], list[str]]:
        """Accepts all tools as they are now. Returns what is new, and the servers that did not start."""
        news, missing = [], []
        for server in self._servers.values():
            if not server.client:
                missing.append(server.name)
                continue
            own = {**server.held, **server.accepted}
            news += [f"{server.name}: {line}" for line in self._lock.news(server.name, own)]
            self._lock.accept(server.name, own)
        self._lock.save(self._servers)
        return news, missing

    def review(self, log: Iterable[Mapping[str, Any]]) -> Iterator[str]:
        """Compares the tools that are on with those that were called."""
        calls: Counter[Place] = Counter()
        refused: Counter[tuple[str, ...]] = Counter()
        days = set()
        for line in log:
            days.add(line["at"][:10])
            if line["event"] == "call":
                calls[line["server"], line["name"]] += 1
            elif line["event"] == "refused" and "name" in line:
                refused[line["server"], line["name"], line["why"]] += 1
        yield f"{calls.total()} calls from {min(days)} to {max(days)}." if days else "The log is empty."
        for server in self._servers.values():
            if not server.client:
                yield f"{server.name}: not looked at, because it did not start"
                continue
            used = {name for name in server.tools if calls[server.name, name]}
            safe = {name for name, tool in server.tools.items() if reads(tool)}
            yield f"{server.name}: {len(used)} of {len(server.tools)} tools were used"
            if others := len(server.tools.keys() - used - safe):
                yield f"  Of the others, {others} may change something. Without them:"
                yield f'  "enabledTools": {json.dumps(sorted(used | safe))}'
        for (server, name, why), times in refused.most_common():
            yield f"Refused, because it is {why}: {name} of {server} ({times})"

    async def search(self, query: str | list[str], limit: int = DEFAULT_LIMIT) -> dict[str, Any]:
        await self.ready()
        for server in self._servers.values():
            server.retry()
        limit = max(1, min(limit, MAX_LIMIT))
        own = self._index.search_all(query, limit)
        guests = self._guests.search_all(query, max(GUESTS, limit - len(own)))
        hits = own + guests
        suppliers = [*self._index.suppliers(own, SUPPLIERS), *self._guests.suppliers(guests, SUPPLIERS)]

        def definition(tool: Any) -> dict[str, Any]:
            server = self._servers[tool.server]
            marked = {"reads": True} if self._reading_tool and reads(server.tools[tool.name]) else {}
            return {**server.definition(tool.name), **marked}

        found = [{"server": hit.server, **definition(hit)} for hit in hits]
        for tool in suppliers[:SUPPLIERS]:
            found.append({"server": tool.server, **definition(tool), "gives": tool.param})
        self._memory.searched(
            query if isinstance(query, str) else "\n".join(query), [(hit.server, hit.name) for hit in hits]
        )
        if self._audit:
            self._audit.note("search", shown=[{"server": tool["server"], "name": tool["name"]} for tool in found])
        answer: dict[str, Any] = {"tools": found}
        missing = {server.name: server.problem for server in self._servers.values() if not server.client}
        if not found and len(missing) == len(self._servers):
            answer["note"] = "None of the servers is there now."
        elif not found:
            answer["note"] = "No tool shares a word with this search. Try other words."
        if missing:
            answer["missing servers"] = missing
        if held := {server.name: len(server.held) for server in self._servers.values() if server.held}:
            answer["tools that the user has to accept first"] = held
        return answer

    def _learn(self, request: str, name: str, server: str) -> None:
        upstream = self._servers.get(server)
        (upstream.index if upstream else self._index).learn(request, name, server)

    async def call(
        self,
        server: str,
        name: str,
        arguments: dict[str, Any] | None = None,
        progress: Any = None,
        *,
        only_reads: bool = False,
    ) -> types.CallToolResult:
        upstream = self._servers.get(server)
        client = await upstream.connection() if upstream else None
        if upstream and not client and (name in upstream.tools or not upstream.listed):
            return _failure(f"The server {server!r} cannot be reached: {upstream.problem}")
        if refused := self._refused(server, name, only_reads):
            return refused
        forward = lambda: self._forward(upstream, client, name, arguments, progress, only_reads)
        if not self._audit:
            return await forward()
        own = upstream.tools[name].get("inputSchema", {}).get("properties")
        number, start = os.urandom(4).hex(), time.monotonic()
        given = sorted(own.keys() & (arguments or {}).keys()) if isinstance(own, dict) else []
        try:
            self._audit.note("call", call=number, server=server, name=name, arguments=given)
        except OSError as error:
            return self._unwritten(error)
        end = "unknown"  # such as when the client gives up
        try:
            result = await forward()
            end = "failed" if result.is_error else "worked"
            return result
        finally:
            try:
                self._audit.note("end", call=number, how=end, seconds=round(time.monotonic() - start, 3))
            except OSError as error:  # The call is over, so this must not look like a failure.
                _log(f"the end of a call is not in the log: {error}")

    def _unwritten(self, error: OSError) -> types.CallToolResult:
        """Who wants a log of all calls does not want one that is not in it."""
        _log(f"the log of calls cannot be written: {error}")
        return _failure("Nothing was done, because the log of calls cannot be written. The user has to look at it.")

    def _refused(self, server: str, name: str, only_reads: bool) -> types.CallToolResult | None:
        """The answer to a call that may not go on to the server, as its tools are now."""
        upstream = self._servers.get(server)
        why = "unknown"
        if upstream and name in upstream.tools:
            if not only_reads or reads(upstream.tools[name]):
                return None
            why = "not only reading"
        elif upstream and name in upstream.held:
            why = "not accepted"
        elif upstream and name in upstream.off:
            why = "off"
        if self._audit:
            # A name that no server has is a text of the model, and may say anything.
            place = {} if why == "unknown" else {"server": server, "name": name}
            try:
                self._audit.note("refused", why=why, **place)
            except OSError as error:
                return self._unwritten(error)
        if why == "not accepted":
            return _failure(f"The user has to accept {name!r} of {server!r} first, because it is new or has changed.")
        if why == "not only reading":
            return _failure(f"{name!r} of {server!r} may change something. Call it with call_tool.")
        return _failure(f"There is no tool {name!r} on a server {server!r}. Find tools with search_tools.")

    async def _forward(
        self,
        upstream: Upstream,
        client: Client,
        name: str,
        arguments: dict[str, Any] | None,
        progress: Any,
        only_reads: bool,
    ) -> types.CallToolResult:
        server, progress = upstream.name, upstream.told(progress)
        try:
            try:
                result = await client.call_tool(name, arguments, progress_callback=progress)
            except SessionNotFoundError:  # The server forgot this client, and did not look at the call.
                upstream.lose(client)
                client = await upstream.connection() or client
                if refused := self._refused(server, name, only_reads):  # It may have come back with other tools.
                    return refused
                result = await client.call_tool(name, arguments, progress_callback=progress)
        except ConnectionClosedError as error:
            upstream.lose(client)
            why = upstream.reason(error)
            return _failure(f"The connection to {server!r} broke. Whether the call did its work is unknown: {why}")
        except Exception as error:
            return _failure(f"The server {server!r} answered with an error: {upstream.reason(error)}")
        if not result.is_error:
            self._memory.called(server, name)
        return upstream.without_keys(result)

    async def _list_tools(self, _context: Any, _params: Any) -> types.ListToolsResult:
        return types.ListToolsResult(tools=self.tools)

    async def _call_tool(self, context: Any, params: types.CallToolRequestParams) -> types.CallToolResult:
        asked = params.arguments or {}
        try:
            if params.name == "search_tools" and asked.get("query"):
                answer = await self.search(asked["query"], int(asked.get("limit") or DEFAULT_LIMIT))
                return types.CallToolResult(content=[types.TextContent(text=_json(answer))])
            only_reads = self._reading_tool and params.name == READING_TOOL
            if (params.name == "call_tool" or only_reads) and asked.get("name"):
                arguments = asked.get("arguments")
                if isinstance(arguments, str):  # Some models write the arguments as text.
                    arguments = json.loads(arguments or "{}")
                if not isinstance(arguments or {}, dict):
                    raise TypeError('"arguments" is not an object')
                report = context.session.report_progress
                place = asked.get("server", ""), asked["name"]
                return await self.call(*place, arguments, report, only_reads=only_reads)
        except (ValueError, TypeError) as error:
            return _failure(f"The arguments of {params.name} are wrong: {error}")
        except OSError as error:
            return self._unwritten(error)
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
        if self._reading_tool and self._lock is None:
            _log(f"{READING_TOOL} believes what the servers say. With --lock, they cannot say something else later")
        await self.ready()
        _log(self.summary())


def _about(servers: Iterable[str]) -> str:
    return (
        f"You can use the tools of these MCP servers: {', '.join(servers)}. They are not in your list "
        "of tools, so search for them before you say that something cannot be done."
    )


def _tools(servers: Iterable[str], reading_tool: bool = False) -> list[dict[str, Any]]:
    call = {
        "type": "object",
        "properties": {
            "server": {"type": "string", "description": "The server of the tool."},
            "name": {"type": "string", "description": "The name of the tool."},
            "arguments": {"type": "object", "description": "What the inputSchema of the tool asks for."},
        },
        "required": ["server", "name"],
    }
    reading = {
        "name": READING_TOOL,
        "description": 'Calls a tool that search_tools returned with "reads": true, so one that changes nothing. '
        "Use call_tool for all others.",
        "inputSchema": call,
        "annotations": {"readOnlyHint": True},
    }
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
        *([reading] if reading_tool else []),
        {"name": "call_tool", "description": "Calls a tool that search_tools returned.", "inputSchema": call},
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


def read_variables(path: Path) -> dict[str, str]:
    """The environment variables that a configuration file names, and their values."""
    named = VARIABLE.findall(json.dumps(_read(path)))
    return {name: os.environ[name] for name, _ in named if name in os.environ}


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


async def _review(gateway: Gateway, audit: Audit) -> None:
    async with gateway.connected(patience=120):
        await gateway.ready()
        for says in gateway.review(audit.read()):
            print(says)


async def _accept(gateway: Gateway) -> None:
    async with gateway.connected(patience=120):
        await gateway.ready()
        news, missing = gateway.accept()
        print("\n".join(news) or "Nothing has changed.")
        if missing:
            raise SystemExit(f"toolcue: not looked at, because they did not start: {', '.join(missing)}")


def main() -> None:
    if sys.argv[1:2] in (["check"], ["wrap"]):
        raise SystemExit(f"toolcue: this is in the npm package: npx toolcue {sys.argv[1]}")
    about = "An MCP server that puts all your MCP servers behind two tools: search_tools and call_tool."
    parser = argparse.ArgumentParser(prog="toolcue", description=about)
    parser.add_argument("servers", type=Path, help='a JSON file with "mcpServers"')
    parser.add_argument("lessons", type=Path, nargs="?", help="a file that keeps what the gateway learns")
    parser.add_argument("--search", metavar="WORDS", help="print what a search finds, and stop")
    parser.add_argument(
        "--lock", metavar="FILE", type=Path, help="hold back tools that are not defined as in this file"
    )
    parser.add_argument(
        "--accept", action="store_true", help="write all tools as they are now to the --lock file, and stop"
    )
    parser.add_argument(
        "--audit", metavar="FILE", type=Path, help="add a line for each search and call, without what is in it"
    )
    parser.add_argument(
        "--review",
        action="store_true",
        help="print which tools can change something and were never used, by the --audit file, and stop",
    )
    parser.add_argument(
        "--reading-tool",
        action="store_true",
        help=f"add {READING_TOOL}, which calls only tools that say that they change nothing, for clients that ask "
        "the user about each tool",
    )
    parser.add_argument(
        "--keep", metavar="DAYS", type=int, help="forget at the start what was learned longer ago than this"
    )
    parser.add_argument("--version", action="version", version=__version__)
    arguments = parser.parse_args()
    if NESTED in os.environ:
        raise SystemExit("toolcue: a gateway does not start another one")
    if arguments.accept and not arguments.lock:
        parser.error("--accept needs a --lock file to write to")
    if arguments.review and not arguments.audit:
        parser.error("--review needs an --audit file to read")
    logging.getLogger("mcp").setLevel(logging.CRITICAL)  # The gateway says itself what goes wrong.
    # On Windows, a text that goes to a file or to another program may have no letter for every sign.
    sys.stdout.reconfigure(errors="backslashreplace")
    try:
        if arguments.lock and not arguments.accept and not arguments.lock.exists():
            raise ValueError(f"there is no {arguments.lock} yet, which --accept writes")
        if arguments.review and not arguments.audit.exists():
            raise ValueError(f"there is no {arguments.audit} yet, which the gateway writes")
        if arguments.keep is not None and arguments.lessons:
            forget_lessons(arguments.lessons, arguments.keep)
        audit = arguments.audit and Audit(arguments.audit)
        gateway = Gateway(
            read_servers(arguments.servers),
            arguments.lessons,
            read_searches(arguments.servers),
            lock=arguments.lock and Lock(arguments.lock),
            audit=audit,
            variables=read_variables(arguments.servers),
            reading_tool=arguments.reading_tool,
        )
    except (OSError, ValueError) as error:
        raise SystemExit(f"toolcue: {arguments.servers}: {error}") from None
    try:
        if arguments.accept:
            anyio.run(_accept, gateway)
        elif arguments.review:
            anyio.run(_review, gateway, audit)
        elif arguments.search:
            anyio.run(_try, gateway, arguments.search)
        else:
            anyio.run(gateway.serve)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
