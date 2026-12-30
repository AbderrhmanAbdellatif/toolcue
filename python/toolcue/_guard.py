"""What the gateway lets through: which tools, which versions of them, and which texts."""

from __future__ import annotations

import json
import os
import re
from collections.abc import Collection, Iterator, Mapping
from datetime import datetime, timezone
from pathlib import Path
from typing import IO, Any
from urllib.parse import quote, unquote, urlsplit

Tool = dict[str, Any]

# What nobody sees in a text, but a model reads: marks that turn the direction of the text, signs
# without a width, and copies of the letters that have no picture. Persian, the languages of India
# and emoji need the joiners U+200C and U+200D, so these stay.
INVISIBLE = re.compile(
    "[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u180e\u200b\u202a-\u202e"
    "\u2060-\u206f\ufeff\U000e0000-\U000e01ef]"
)
# Git knows an author by `GIT_AUTHOR_NAME`, who is no secret.
SECRET_NAME = re.compile(r"key|token|secret|pass|auth(?!or(?!i[sz]))|credential|cookie", re.IGNORECASE)
# A value with such a name is secret from 4 letters on, and one with another name from 8. Shorter
# ones, such as "true" or "info", are also in texts that have nothing to do with them.
LEAST_SECRET, LEAST_VALUE = 4, 8
# A key of letters alone may be a word, such as the password "postgres", and results have words. Longer
# ones are none: of the words in the definitions of 69 public servers, 23% have 8 letters or more, and
# 0.5% have 16, which are nearly all names such as `fileAbsolutePath`.
LEAST_LETTERS = 16
# A value with a name in a longer text: "TOKEN=abc" after "-e", "Server=db;Password=abc", or
# '{"Authorization": "Bearer abc"}'.
NAMED = re.compile(
    r"""([\w-]+)(?:=|["']\s*:|:\s)\s*["']?(?:(?:Bearer|Basic|Token)\s+)?(?=([^\s;&"',]+))""", re.IGNORECASE
)
# An address, up to its path. Some servers have the key of the user in the path. Without the `\b`, a
# server could keep the gateway busy for hours with a long word. A password can have an `@` too.
ADDRESS = re.compile(r"\b(\w+://)(?:[^\s/]*@)?([^\s/?#\"'<>]+)/?([^\s\"'<>]*)")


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
    """Whether this is the name. A `*` stands for any letters.

    A regular expression could take hours for a long name that a server made for that.
    """
    first, *parts = pattern.split("*")
    if not parts:
        return pattern == name
    at, end = len(first), len(name) - len(parts[-1])
    if at > end or not (name.startswith(first) and name.endswith(parts[-1])):
        return False
    for part in parts[:-1]:
        found = name.find(part, at, end)
        if found < 0:
            return False
        at = found + len(part)
    return True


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
    """Takes the secrets of a server's settings out of texts, such as an error with the whole address.

    `variables` are the environment variables that the settings name, and their values.
    """

    def __init__(self, settings: Mapping[str, Any], variables: Mapping[str, str] | None = None) -> None:
        found = set((variables or {}).values())
        named = list((variables or {}).items())
        for name, value in (settings.get("env") or {}).items():
            named.append((name, str(value)))
            if len(str(value)) >= LEAST_VALUE:
                found.add(str(value))
        headers = [(name, str(value)) for name, value in (settings.get("headers") or {}).items()]
        option = ""
        for text in map(str, [settings.get("url") or "", *(settings.get("args") or ())]):
            name, _, value = text.partition("=")
            named += [(own, secret) for own, secret in ((option, text), (name, value)) if own.startswith("-")]
            if option in ("--header", "-H"):
                name, _, value = text.partition(":")
                headers.append((name, value.strip()))
            option = text
            parts, own = _in_address(text)
            found |= parts
            named += own
        for text in map(str, [*(settings.get("args") or ()), *(settings.get("env") or {}).values()]):
            named += [*_in_address(text)[1], *NAMED.findall(text)]
        for name, value in headers:
            token = value.partition(" ")[2]  # such as "Bearer abc"
            found |= {value, token}
            named += [(name, value), (name, token)]
        keys = {value for name, value in named if SECRET_NAME.search(name)}
        longest_first = lambda texts, least: sorted((t for t in texts if len(t) >= least), key=len, reverse=True)
        keys |= {quote(key, safe="") for key in keys}
        self._found = longest_first(found | keys, LEAST_SECRET)
        no_words = (key for key in keys if len(key) >= LEAST_LETTERS or not key.isalpha())
        self.keys = longest_first(no_words, LEAST_VALUE)

    def out_of(self, text: str) -> str:
        text = ADDRESS.sub(lambda url: url[1] + url[2] + ("/***" if url[3] else ""), text)
        for secret in self._found:
            text = text.replace(secret, "***")
        return text

    def out_of_result(self, result: Any) -> Any:
        """Takes keys out of what a tool gives back.

        Everything else stays, because an address or the path of a folder can be what the user wants.
        """
        if isinstance(result, str):
            for key in self.keys:
                result = result.replace(key, "***")
        elif isinstance(result, list):
            return [self.out_of_result(inner) for inner in result]
        elif isinstance(result, dict):
            return {self.out_of_result(name): self.out_of_result(inner) for name, inner in result.items()}
        return result


def _in_address(text: str) -> tuple[set[str], list[tuple[str, str]]]:
    """What an address says besides where it is, and what of it has a name."""
    try:
        url = urlsplit(text)
        user, password = url.username, url.password
        query = [(name, value) for name, _, value in (part.partition("=") for part in url.query.split("&"))]
    except ValueError:
        return set(), []
    if not url.netloc:
        return set(), []
    named = [("password", password or ""), *query]
    parts = [user or "", password or "", *url.path.split("/"), *(text for pair in query for text in pair)]
    # The words of a path, such as "mcp" or "api", say nothing.
    found = {own for part in parts if len(part) >= LEAST_VALUE for own in (part, unquote(part))}
    return found, [(name, own) for name, value in named for own in (value, unquote(value))]


def is_open(url: str) -> bool:
    """Whether others in the network can read what goes to this address."""
    try:
        parts = urlsplit(url)
    except ValueError:  # The connection will say what is wrong with it.
        return False
    return parts.scheme == "http" and parts.hostname not in ("localhost", "127.0.0.1", "::1")


class Audit:
    """A line of JSON for each search and call: which tools, when, and how it ended.

    It has no values of arguments, no texts of searches and no results.
    """

    def __init__(self, file: Path) -> None:
        self._file = file

    def note(self, event: str, **what: Any) -> None:
        now = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
        add_line(self._file, json.dumps({"at": now, "event": event, **what}))

    def read(self) -> Iterator[dict[str, Any]]:
        """What happened so far, without a line that was cut, as when the disk was full."""
        with open(self._file, encoding="utf-8") as lines:
            for line in lines:
                try:
                    yield json.loads(line)
                except ValueError:
                    continue


def add_line(file: Path, line: str) -> None:
    """Adds a line to a file that only this user can read."""
    with private(file) as lines:
        if end := lines.seek(0, os.SEEK_END):
            lines.seek(end - 1)
            if lines.read(1) != b"\n":  # such as when the disk was full, or after somebody has edited it
                line = "\n" + line
        lines.write(line.encode() + b"\n")


def private(file: Path) -> IO[bytes]:
    """Opens a file to add lines. If it is new, only this user can read it."""
    return open(file, "ab+", opener=lambda path, flags: os.open(path, flags, 0o600))
