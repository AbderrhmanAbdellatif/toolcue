"""Do more tasks get done when a model gets its tools from a better search?

    pip install toolcue onnxruntime "tokenizers>=1"
    python3 benchmark/prepare.py
    (cd js && npm ci && npm run build)
    python3 benchmark/tasks.py http://127.0.0.1:11434/v1 qwen3:0.6b [--data DIR] [--tasks 200]

It talks to any service with the chat completions API: Ollama, llama.cpp, vLLM, or one that costs
money, with its key in OPENAI_API_KEY. Every answer is kept in tasks-MODEL.jsonl, so that a run can
stop and go on, and `--report` only reads this file.

The tasks are those of BFCL that need one call, and BFCL says which arguments are right. All 1,287
functions of BFCL are the catalog. A search finds five of them, the model gets these five and the
request, and has three tries to make the call. If its arguments do not fit the schema, it gets the
error that a server would send. A task is done when the function and all arguments are right.
"""

import argparse
import hashlib
import json
import math
import os
import random
import re
import subprocess
import sys
import time
import urllib.request
import zipfile
from collections import Counter, defaultdict
from glob import glob
from statistics import mean, quantiles

from shared import HERE
from toolcue import HOW_TO_SEARCH, Index

TRIES = 3
SYSTEM = "Do what the user asks for with one of the tools. If no tool can do it, say so."
PARTS = {"dev": ["simple_python", "multiple"], "test": ["live_simple", "live_multiple"]}
TYPES = {"dict": "object", "float": "number", "tuple": "array", "any": None}


def tasks_of(folder):
    """The functions of BFCL as tools, and the tasks that need one call of one of them."""
    [wheel] = glob(os.path.join(folder, "cache", "bfcl", "*.whl"))
    archive = zipfile.ZipFile(wheel)

    def lines(part, answers=""):
        text = archive.read(f"bfcl_eval/data/{answers}BFCL_v4_{part}.json").decode()
        return [json.loads(line) for line in text.splitlines() if line.strip()]

    tools, tasks = {}, {"dev": [], "test": []}
    for role, parts in PARTS.items():
        for part in parts:
            truth = {one["id"]: one["ground_truth"] for one in lines(part, "possible_answer/")}
            for one in lines(part):
                for function in one["function"]:
                    name = re.sub(r"[^\w-]", "_", function["name"])
                    tool = {"name": name, "description": function.get("description", ""),
                            "schema": schema_of(function.get("parameters", {}))}
                    if len(json.dumps(tool)) > len(json.dumps(tools.get(name, ""))):
                        tools[name] = tool
                [turn], [answer] = one["question"], truth[one["id"]]
                [(function, right)] = answer.items()
                if [message["role"] for message in turn] == ["user"]:
                    tasks[role].append({"id": one["id"], "text": turn[0]["content"], "right": right,
                                        "tool": re.sub(r"[^\w-]", "_", function)})
    return list(tools.values()), tasks


def schema_of(schema):
    """The schema of a function in BFCL, as JSON Schema."""
    if isinstance(schema, list):
        return [schema_of(inner) for inner in schema]
    if not isinstance(schema, dict):
        return schema
    made = {key: schema_of(inner) for key, inner in schema.items()}
    if isinstance(schema.get("type"), str):
        kind = TYPES.get(schema["type"], schema["type"])
        made = {**made, "type": kind} if kind else {key: made[key] for key in made if key != "type"}
    return made


def fits(value, possible):
    """Whether a value is the right one, by the rules of BFCL (ast_checker.py)."""
    plain = lambda text: re.sub(r"[ ,./\-_*^]", "", text).lower().replace("'", '"')
    if isinstance(value, str) and isinstance(possible, str):
        return plain(value) == plain(possible)
    if isinstance(value, dict) and isinstance(possible, dict):
        return is_right(value, possible)
    if isinstance(value, list) and isinstance(possible, list):
        return len(value) == len(possible) and all(map(fits, value, possible))
    return isinstance(value, bool) == isinstance(possible, bool) and value == possible


def is_right(arguments, right):
    """`right` has the values that count for each argument. An empty text says that it can be left out."""
    lists = {name: own if isinstance(own, list) else [own] for name, own in right.items()}
    if any(name not in lists or not any(fits(value, one) for one in lists[name]) for name, value in arguments.items()):
        return False
    return all(name in arguments or "" in own for name, own in lists.items())


def complaint(arguments, schema):
    """What a server says about arguments that do not fit its schema."""
    if not isinstance(arguments, dict):
        return "the arguments are not an object"
    properties = schema.get("properties", {})
    for name in schema.get("required", []):
        if name not in arguments:
            return f"'{name}' is a required property"
    kinds = {"string": str, "integer": int, "number": (int, float), "boolean": bool, "array": list, "object": dict}
    for name, value in arguments.items():
        if name not in properties:
            return f"there is no parameter '{name}'"
        own = properties[name]
        kind = kinds.get(own.get("type"))
        whole = own.get("type") == "integer" and isinstance(value, float) and value.is_integer()
        if kind and not whole and (not isinstance(value, kind) or (isinstance(value, bool) and kind is not bool)):
            return f"{json.dumps(value)} is not of type '{own['type']}' at '{name}'"
        if own.get("enum") and value not in own["enum"]:
            return f"{json.dumps(value)} is not one of {json.dumps(own['enum'])} at '{name}'"
    return None


class Model:
    """A model behind the chat completions API. Asked the same again, it gives the kept answer."""

    def __init__(self, url, name, more, file):
        self.url, self.name, self.more, self.file = url, name, more, file
        self.kept = {}
        if os.path.exists(file):
            for line in open(file, encoding="utf-8"):
                one = json.loads(line)
                self.kept[one["asked"]] = one

    def ask(self, messages, tools):
        body = {"model": self.name, "messages": messages, "temperature": 0, "seed": 1, "max_tokens": 512, **self.more}
        if tools:
            body["tools"] = [{"type": "function", "function": {
                "name": tool["name"], "description": tool["description"], "parameters": tool["schema"]}}
                for tool in tools]
        asked = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
        if asked not in self.kept:
            headers = {"Content-Type": "application/json"}
            if key := os.environ.get("OPENAI_API_KEY"):
                headers["Authorization"] = f"Bearer {key}"
            request = urllib.request.Request(self.url.rstrip("/") + "/chat/completions", json.dumps(body).encode(), headers)
            start = time.perf_counter()
            with urllib.request.urlopen(request, timeout=1800) as answer:
                said = json.load(answer)
            one = {"asked": asked, "message": said["choices"][0]["message"], "seconds": time.perf_counter() - start,
                   "read": said["usage"]["prompt_tokens"], "wrote": said["usage"]["completion_tokens"]}
            self.kept[asked] = one
            with open(self.file, "a", encoding="utf-8") as file:
                print(json.dumps(one, ensure_ascii=False), file=file, flush=True)
        return self.kept[asked]


def calls_of(message):
    for call in message.get("tool_calls") or []:
        try:
            yield call, call["function"]["name"], json.loads(call["function"]["arguments"] or "{}")
        except ValueError:
            yield call, call["function"]["name"], None


class Run:
    """One task with one way to find the tools: what the model did, and what it took."""

    def __init__(self, model, task, tools):
        self.read = self.wrote = self.tries = 0
        self.seconds = 0.0
        self.model, self.task = model, task
        self.messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": task["text"]}]
        self.shown = [tool["name"] for tool in tools]
        self.end = self.work(tools)

    def ask(self, tools):
        answer = self.model.ask(self.messages, tools)
        self.read += answer["read"]
        self.wrote += answer["wrote"]
        self.seconds += answer["seconds"]
        return answer["message"]

    def work(self, tools):
        own = {tool["name"]: tool for tool in tools}
        while self.tries < TRIES:
            message = self.ask(tools)
            called = next(calls_of(message), None)
            if called is None:
                return "no call"
            self.tries += 1
            call, name, arguments = called
            if name not in own:
                problem = f"there is no tool {name}"
            elif problem := complaint(arguments, own[name]["schema"]):
                pass
            elif name != self.task["tool"]:
                return "another tool"
            else:
                return "done" if is_right(arguments, self.task["right"]) else "wrong values"
            self.messages += [
                {"role": "assistant", "content": message.get("content") or "", "tool_calls": [call]},
                {"role": "tool", "tool_call_id": call.get("id", ""), "content": f"Error: {problem}"},
            ]
        return "wrong form"


def bm25(tools):
    """The textbook formula over name, description and parameters, as many frameworks have it."""
    split = lambda text: re.findall(r"[a-z0-9]+", re.sub(r"(?<=[a-z])(?=[A-Z])", " ", text).lower())
    texts = [split(" ".join([tool["name"], tool["description"], *tool["schema"].get("properties", {})])) for tool in tools]
    spread, length = Counter(word for text in texts for word in set(text)), mean(map(len, texts))
    counts = [Counter(text) for text in texts]

    def find(request):
        scores = []
        for at, own in enumerate(counts):
            score = 0
            for word in set(split(request)) & own.keys():
                rarity = math.log(1 + (len(tools) - spread[word] + 0.5) / (spread[word] + 0.5))
                score += rarity * own[word] * 2.5 / (own[word] + 1.5 * (0.25 + 0.75 * len(texts[at]) / length))
            scores.append((-score, tools[at]["name"]))
        return [name for score, name in sorted(scores)[:5] if score < 0]

    return find


#: What a model sees before it has found any tool, as in agents that load tools later.
FINDER = {
    "name": "search_tools",
    "description": "Finds tools by what they do. The best five are then in your list of tools.",
    "schema": {"type": "object", "properties": {"query": {"type": "string", "description": HOW_TO_SEARCH}},
               "required": ["query"]},
}


class Searched(Run):
    """The model writes the search itself."""

    def __init__(self, model, task, find, tools):
        self.find, self.all, self.query = find, tools, ""
        super().__init__(model, task, [FINDER])

    def work(self, tools):
        self.messages[0] = {"role": "system", "content": f"{SYSTEM} First find the tool with search_tools."}
        message = self.ask(tools)
        called = next(calls_of(message), None)
        if called is None or called[1] != FINDER["name"] or not isinstance(called[2], dict):
            return "no search"
        call, _, arguments = called
        query = arguments.get("query") or ""
        self.query = query if isinstance(query, str) else "\n".join(map(str, query))
        self.shown = self.find(self.query)
        found = f"Found: {', '.join(self.shown)}" if self.shown else "Found nothing"
        self.messages += [
            {"role": "assistant", "content": message.get("content") or "", "tool_calls": [call]},
            {"role": "tool", "tool_call_id": call.get("id", ""), "content": found},
        ]
        return super().work([self.all[name] for name in self.shown])


def searches(tools, past, folder):
    """The ways to find tools for a request, each from the texts to the names of five tools."""
    import embed

    plain = Index()
    plain.add([{**tool, "inputSchema": tool["schema"]} for tool in tools])
    taught = Index()
    taught.add([{**tool, "inputSchema": tool["schema"]} for tool in tools])
    for task in past:
        taught.learn(task["text"], task["tool"])
    names = [tool["name"] for tool in tools]
    kept = os.environ.get("TOOLCUE_MODELS", os.path.join(HERE, "models"))
    own = [{**tool, "server": None} for tool in tools]
    deep = lambda text: [hit.name for hit in plain.search_all(text, embed.DEPTH)]
    ways = {
        "BM25": bm25(tools),
        "toolcue": lambda text: [hit.name for hit in plain.search_all(text, 5)],
        "toolcue that has learned": lambda text: [hit.name for hit in taught.search_all(text, 5)],
    }
    for name in ("bge-small-en-v1.5", "multilingual-e5-small"):
        near = embed.Model(os.path.join(kept, name), *embed.MODELS[name]).search(own, names)
        ways[name] = lambda text, near=near: near(text)[:5]
        joined = embed.fused(deep, near)
        ways[f"toolcue with {name}"] = lambda text, joined=joined: joined(text)[:5]
    return ways


def ported(tools, texts):
    """What the searches of 18 agents and frameworks find."""
    script = os.path.join(HERE, "tasks.mjs")
    asked = json.dumps({"tools": tools, "texts": texts})
    return json.loads(subprocess.run(["node", script], input=asked, capture_output=True, check=True, text=True).stdout)


def share(hits):
    return 100 * mean(hits)


def interval(values, draws=4000):
    """95% of the means of random draws are between these two."""
    rng = random.Random(1)
    means = sorted(mean(rng.choices(values, k=len(values))) for _ in range(draws))
    return means[draws // 40], means[-draws // 40 - 1]


def chance(better, worse):
    """How likely it is that two ways which are equally good differ in this way or more (McNemar, exact)."""
    n = better + worse
    return min(1, 2 * sum(math.comb(n, k) for k in range(min(better, worse) + 1)) / 2**n)
