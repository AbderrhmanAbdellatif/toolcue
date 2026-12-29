"""What the gateway lets through: which tools, which versions of them, and which texts."""

from __future__ import annotations

import json
import os
import re
from collections.abc import Collection, Iterable, Mapping
from datetime import datetime, timezone
from pathlib import Path
from typing import IO, Any
from urllib.parse import unquote, urlsplit

Tool = dict[str, Any]

# What nobody sees in a text, but a model reads: marks that turn the direction of the text, signs
# without a width, and copies of the letters that have no picture. Persian, the languages of India
# and emoji need the joiners U+200C and U+200D, so these stay.
INVISIBLE = re.compile(
    "[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u180e\u200b\u202a-\u202e"
    "\u2060-\u206f\ufeff\U000e0000-\U000e01ef]"
)
SECRET_NAME = re.compile(r"key|token|secret|pass|auth|credential", re.IGNORECASE)
# A value with such a name is secret from 4 letters on, and one with another name from 8. Shorter
# ones, such as "true" or "info", are also in texts that have nothing to do with them.
LEAST_SECRET, LEAST_VALUE = 4, 8
# An address, up to its path. Some servers have the key of the user in the path.
ADDRESS = re.compile(r"(\w+://)(?:[^\s/@]*@)?([^\s/?#\"'<>]+)/?([^\s\"'<>]*)")


class Policy:
    """Which tools of a server may be found and called.

    A tool that is not allowed is not in the index, and a call of it does not reach the server.
    """

    def __init__(self, settings: Mapping[str, Any]) -> None:
        self._on = _names(settings, "enabledTools")
        self._off = _names(settings, "disabledTools") or []
        self._read_only = settings.get("readOnly", False)
        if not isinstance(self._read_only, bool):
            raise ValueError('"readOnly" is not true or false')

    def allows(self, tool: Tool) -> bool:
        if self._read_only and not reads(tool):
            return False
        on = self._on is None or any(_fits(name, tool["name"]) for name in self._on)
        return on and not any(_fits(name, tool["name"]) for name in self._off)

    def unknown(self, names: Collection[str]) -> list[str]:
        """What the settings name and the server does not have, as after a slip of the pen."""
        own = dict.fromkeys([*(self._on or ()), *self._off])
        return [name for name in own if "*" not in name and name not in names]


def reads(tool: Tool) -> bool:
    """Whether the server says that the tool changes nothing. Nobody has checked this."""
    return (tool.get("annotations") or {}).get("readOnlyHint") is True


def _names(settings: Mapping[str, Any], key: str) -> list[str] | None:
    names = settings.get(key)
    if names is not None and not (isinstance(names, list) and all(isinstance(name, str) for name in names)):
        raise ValueError(f'"{key}" is not a list of names')
    return names


def _fits(pattern: str, name: str) -> bool:
    """Whether this is the name. A `*` stands for any letters."""
    if "*" not in pattern:
        return pattern == name
    return bool(re.fullmatch(".*".join(map(re.escape, pattern.split("*"))), name, re.DOTALL))


class Lock:
    """The definitions that the user has accepted. All others are held back.

    The file has them in full and in a fixed order. So a review sees what a server has changed,
    for example in a pull request.
    """

    def __init__(self, file: Path) -> None:
        self._file = file
        self._servers: dict[str, dict[str, Tool]] = {}
        if file.exists():
            servers = json.loads(file.read_text(encoding="utf-8")).get("servers")
            if not isinstance(servers, dict) or not all(isinstance(tools, dict) for tools in servers.values()):
                raise ValueError(f'{file} has no "servers"')
            self._servers = servers

    def accepts(self, server: str, tool: Tool) -> bool:
        own = self._servers.get(server, {}).get(tool["name"])
        return own is not None and _text(own) == _text(tool)

    def news(self, server: str, tools: Mapping[str, Tool]) -> list[str]:
        """What is different from the accepted definitions, a line for each tool."""
        own = self._servers.get(server, {})
        lines = []
        for name in sorted({*own, *tools}):
            if name not in own:
                lines.append(f"{name} is new")
            elif name not in tools:
                lines.append(f"{name} is gone")
            elif not self.accepts(server, tools[name]):
                keys = sorted({*own[name], *tools[name]})
                changed = [key for key in keys if _text(own[name].get(key)) != _text(tools[name].get(key))]
                lines.append(f"{name} has another {', '.join(changed)}")
        return lines

    def accept(self, server: str, tools: Mapping[str, Tool]) -> None:
        self._servers[server] = dict(tools)

    def save(self, servers: Collection[str]) -> None:
        """Writes the file, without the servers that are no longer used."""
        kept = {name: tools for name, tools in self._servers.items() if name in servers}
        text = json.dumps({"servers": kept}, ensure_ascii=False, indent=2, sort_keys=True)
        # Who reads this has to see what is there.
        text = INVISIBLE.sub(lambda found: json.dumps(found[0])[1:-1], text)
        new = self._file.with_name(self._file.name + ".new")
        new.write_text(text + "\n", encoding="utf-8")
        new.replace(self._file)


def _text(value: Any) -> str:
    return json.dumps(value, sort_keys=True)


def visible(value: Any) -> Any:
    """The same definition without signs that nobody sees."""
    if isinstance(value, str):
        return INVISIBLE.sub("", value)
    if isinstance(value, list):
        return [visible(inner) for inner in value]
    if isinstance(value, dict):
        return {key: visible(inner) for key, inner in value.items()}
    return value


class Secrets:
    """Takes the secrets of a server's settings out of texts, such as an error with the whole address."""

    def __init__(self, settings: Mapping[str, Any], more: Iterable[str] = ()) -> None:
        found = set(more)
        for name, value in (settings.get("env") or {}).items():
            if SECRET_NAME.search(name) or len(str(value)) >= LEAST_VALUE:
                found.add(str(value))
        headers = list(map(str, (settings.get("headers") or {}).values()))
        option = ""
        for text in map(str, [settings.get("url") or "", *(settings.get("args") or ())]):
            name, _, value = text.partition("=")
            for own, secret in ((option, text), (name, value)):
                if own.startswith("-") and SECRET_NAME.search(own):
                    found.add(secret)
            if option in ("--header", "-H"):
                headers.append(text.partition(":")[2].strip())
            option = text
            found |= _in_address(text)
        for value in headers:
            found |= {value, value.partition(" ")[2]}  # such as "Bearer abc"
        self._found = sorted((text for text in found if len(text) >= LEAST_SECRET), key=len, reverse=True)

    def out_of(self, text: str) -> str:
        text = ADDRESS.sub(lambda url: url[1] + url[2] + ("/***" if url[3] else ""), text)
        for secret in self._found:
            text = text.replace(secret, "***")
        return text


def _in_address(text: str) -> set[str]:
    """What an address says besides where it is."""
    try:
        url = urlsplit(text)
        parts = [url.username, url.password, *url.path.split("/"), *re.split("[&=]", url.query)]
    except ValueError:
        return set()
    if not url.netloc:
        return set()
    # The words of a path, such as "mcp" or "api", say nothing.
    return {own for part in parts if part and len(part) >= LEAST_VALUE for own in (part, unquote(part))}


class Audit:
    """A line of JSON for each search and call: which tools, when, and how it ended.

    It has no values of arguments, no texts of searches and no results.
    """

    def __init__(self, file: Path) -> None:
        self._file = file

    def note(self, event: str, **what: Any) -> None:
        now = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
        with private(self._file) as lines:
            lines.write(json.dumps({"at": now, "event": event, **what}).encode() + b"\n")


def private(file: Path) -> IO[bytes]:
    """Opens a file to add lines. If it is new, only this user can read it."""
    return open(file, "ab+", opener=lambda path, flags: os.open(path, flags, 0o600))
