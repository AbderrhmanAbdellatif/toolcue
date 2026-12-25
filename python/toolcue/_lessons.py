from __future__ import annotations

import json
import re
from collections.abc import Iterable, Iterator
from typing import Any

CALLS = {"tool_use", "function_call", "tool_call", "function", "tool-call"}
RESULTS = {"tool_result", "function_call_output", "tool", "tool-return", "retry-prompt"}
USERS = {"user", "human", "user-prompt"}
#: Fields that hold a call or a result: of the Bedrock Converse API, and of the Gemini API.
HOLDERS = {
    "toolUse": "tool_use",
    "toolResult": "tool_result",
    "functionCall": "function_call",
    "function_call": "function_call",
    "functionResponse": "tool_result",
    "function_response": "tool_result",
}


def lessons(messages: Iterable[Any], search: str | None = None) -> list[tuple[str, str]]:
    """The requests in a chat and the tools that answered them, to give to `Index.learn`.

    `search` is the name of the tool that the model searches with. The requests are then its
    searches. The latest search that showed a tool gets the credit when a call of this tool
    did not fail, also when the call went through a tool that takes the name of another one.
    Searches right before it that led to no call count as first tries of the same request, so
    that their words find the tool next time.

    Without `search`, the requests are the messages of the user, each with the tools that were
    called before the next one.

    When a chat goes on, give only its new messages: what is read again counts again.

    The messages can be those of the Anthropic, OpenAI, Gemini and Bedrock Converse APIs, of
    LangChain and of Pydantic AI, or the events of Google ADK, as dictionaries or objects.
    """
    steps = list(_steps(messages, search))
    searches = {place for place, step in enumerate(steps) if isinstance(step, _Search)}
    uses = []
    for at, step in enumerate(steps):
        for name in () if at in searches else step:
            earlier = (place for place in range(at - 1, -1, -1) if place in searches)
            shown = next((place for place in earlier if steps[place].shows(name)), None)
            if shown is not None:
                uses.append((shown, name))
    used = {place for place, _ in uses}
    found = {}
    for place, name in uses:
        found[steps[place].request, name] = None
        while search and place - 1 in searches and place - 1 not in used:
            place -= 1
            found[steps[place].request, name] = None
    return [(request, name) for request, name in found if request]


class _Search:
    def __init__(self, request: str, answer: str | None) -> None:
        self.request = request
        self._answer = answer

    def shows(self, name: str) -> bool:
        """Whether the answer names the tool. A message of the user has no answer and fits any tool."""
        whole = rf"(?<![\w-]){re.escape(name)}(?![\w-])"
        return self._answer is None or bool(re.search(whole, self._answer, re.ASCII))


def _steps(messages: Iterable[Any], search: str | None) -> Iterator[_Search | list[str]]:
    """The searches of a chat, and the names in the calls that did not fail."""
    calls = {}
    for message in messages:
        if _get(_get(message, "content"), "parts") is not None:  # an event of Google ADK
            message = _get(message, "content")
        text = " ".join(_texts(_get(message, "content", "parts"))).strip()
        if not search and text and _kinds(message) & USERS:
            yield _Search(text, None)
        for part in _parts(message):
            kinds = _kinds(part)
            if kinds & CALLS:
                function = _get(part, "function") or part
                arguments = _get(function, "input", "args", "arguments")
                name = _get(function, "name", "tool_name")
                calls[str(_get(part, "call_id", "tool_call_id", "toolUseId", "id", "name"))] = (name, arguments)
            elif kinds & USERS and part is not message and not search:
                yield _Search(" ".join(_texts(_get(part, "content"))), None)
            elif kinds & RESULTS:
                fields = ("tool_use_id", "call_id", "tool_call_id", "toolCallId", "toolUseId", "id", "name")
                call = calls.pop(str(_get(part, *fields)), None)
                if call and call[0] == search:
                    answer = json.dumps(_get(part, "content", "output", "response"), default=str, ensure_ascii=False)
                    # In JSON, a line ends with an escaped "n", which must not stick to the next name.
                    answer = re.sub(r"\\[nrt]", " ", answer)
                    yield _Search(" ".join(_strings(_parsed(call[1]))), answer)
                elif call and not _failed(part, kinds):
                    inner = _get(_parsed(call[1]), "name") if search else None
                    yield [name for name in (call[0], inner) if isinstance(name, str)]


def _get(thing: Any, *names: str) -> Any:
    """The first of these fields that a dictionary or an object has."""
    values = (thing.get(name) if isinstance(thing, dict) else getattr(thing, name, None) for name in names)
    return next((value for value in values if value is not None), None)


def _kinds(part: Any) -> set[Any]:
    return {_get(part, field) for field in ("type", "role", "part_kind") if isinstance(_get(part, field), str)}


def _parts(message: Any) -> list[Any]:
    """The message itself, because some formats have a message for each call and result, and its parts."""
    held = [_get(message, field) for field in ("content", "parts", "tool_calls", "toolCalls")]
    parts = [part for parts in held if isinstance(parts, (list, tuple)) for part in parts]
    for at, part in enumerate(parts):
        for field, kind in HOLDERS.items():
            inner = _get(part, field)
            fields = inner if isinstance(inner, dict) else getattr(inner, "__dict__", None)
            if isinstance(fields, dict):
                parts[at] = {**fields, "type": kind}
    return [message, *parts]


def _failed(result: Any, kinds: set[Any]) -> bool:
    return bool(
        _get(result, "is_error", "error")
        or _get(_get(result, "response"), "error")
        or _get(result, "status") == "error"
        or _get(result, "outcome") not in (None, "success")
        or "retry-prompt" in kinds
    )


def _texts(content: Any) -> list[str]:
    """The texts of a message, without the results of tools."""
    if isinstance(content, str):
        return [content]
    parts = content if isinstance(content, (list, tuple)) else []
    texts = (part if isinstance(part, str) else _get(part, "text") for part in parts)
    return [text for text in texts if isinstance(text, str)]


def _parsed(arguments: Any) -> Any:
    """The arguments of a call, which some formats keep as JSON."""
    try:
        return json.loads(arguments) if isinstance(arguments, str) else arguments
    except ValueError:
        return arguments


def _strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    parts = value.values() if isinstance(value, dict) else value if isinstance(value, list) else []
    return [text for part in parts for text in _strings(part)]
