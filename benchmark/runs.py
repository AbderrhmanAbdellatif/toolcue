"""Download public runs of agents with MCP servers, for mistakes.mjs.

    python3 benchmark/runs.py [OUT_DIR]        (default: benchmark/data)

Needs git and an internet connection. Both sources are read at the pinned revisions below:

- MCPMark: 127 tasks with five servers, by six models of 2026, one run each
- LiveMCPBench: 95 tasks with 69 servers, by an agent with Claude Sonnet 4

Output, in OUT_DIR/runs, one JSON file for each:

    [{"model": ..., "task": ..., "group": ..., "steps": [...]}]

A step is what the agent said, {"said"}, a call, {"call", "id", "args"}, or its end, {"result",
"error", "text"}, with the id of the call, whether the server says that it failed, and the first
characters of what came back. Tasks of one group have the same pages, files or tables.
"""

import ast
import json
import os
import re
import subprocess
import sys
from glob import glob

SOURCES = {
    "mcpmark": ("https://github.com/eval-sys/mcpmark-experiments", "b8a62a98cc3b596c9d2e8a7879478df37a582c46",
                "/verified/trajectories"),
    "livemcpbench": ("https://github.com/icip-cas/LiveMCPBench", "36a51a1065dda49c1e503b87edf33a1e0b331a74",
                     "/baseline/output/claude-sonnet-4-20250514_Qwen3-Embedding-0.6B.json"),
}
HERE = os.path.dirname(os.path.abspath(__file__))
TEXT = 4000


def fetch(cache):
    for name, (url, rev, path) in SOURCES.items():
        root = os.path.join(cache, name)
        if os.path.isdir(os.path.join(root, ".git")):
            continue
        print("fetching", name)
        os.makedirs(root)
        run = lambda *a: subprocess.run(["git", "-C", root, *a], check=True, stdout=subprocess.DEVNULL)
        run("init", "-q")
        run("remote", "add", "origin", url)
        run("sparse-checkout", "set", "--no-cone", path)
        run("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", rev)
        run("checkout", "-q", "FETCH_HEAD")


def parsed(text):
    try:
        return json.loads(text)
    except (TypeError, ValueError):
        return None


def ended(answer):
    """The text of an answer of a server, and whether it says that the call failed."""
    text, error = answer, False
    # The answer may be in a text of another answer.
    while isinstance(own := parsed(text), dict) and (own.get("type") == "text" or isinstance(own.get("content"), list)):
        error = error or own.get("isError") is True
        parts = own["content"] if isinstance(own.get("content"), list) else [own]
        text = "\n".join(str(part.get("text", "")) for part in parts if isinstance(part, dict))
    return {"error": error, "text": text[:TEXT]}


def mcpmark(cache):
    root = os.path.join(cache, "mcpmark", "verified", "trajectories")
    for path in sorted(glob(os.path.join(root, "*", "*", "*", "messages.json"))):
        model, server, task = os.path.relpath(path, root).split(os.sep)[:3]
        steps = []
        for message in json.load(open(path, encoding="utf-8")):
            if message.get("type") == "function_call":
                steps.append({"call": f"mcp__{server}__{message['name']}", "id": message["call_id"],
                              "args": parsed(message["arguments"])})
            elif message.get("type") == "function_call_output":
                steps.append({"result": message["call_id"], **ended(message["output"])})
            elif message.get("role") == "assistant":
                content = message["content"]
                parts = [content] if isinstance(content, str) else [part.get("text", "") for part in content]
                steps.append({"said": "".join(parts)})
        yield {"model": model, "task": f"{server}/{task}", "group": f"{server}/{task.split('__')[0]}", "steps": steps}


def livemcpbench(cache):
    """The agent called all tools through one, which wrote each answer as Python does."""
    [path] = glob(os.path.join(cache, "livemcpbench", "baseline", "output", "*.json"))
    for run in json.load(open(path, encoding="utf-8")):
        steps, calls = [], set()
        for message in run["messages"]:
            if message["role"] == "assistant" and message["content"]:
                steps.append({"said": message["content"]})
            for call in message.get("tool_calls") or []:
                own = parsed(call["function"]["arguments"]) or {}
                if call["function"]["name"] == "execute-tool":
                    args = own.get("params")
                    calls.add(call["id"])
                    steps.append({"call": f"mcp__{own.get('server_name')}__{own.get('tool_name')}", "id": call["id"],
                                  "args": parsed(args) if isinstance(args, str) else args})
            if message.get("tool_call_id") in calls:
                written = re.search(r"text=('(?:[^'\\]|\\.)*'|\"(?:[^\"\\]|\\.)*\")", message["content"], re.S)
                answer = ended(ast.literal_eval(written.group(1)) if written else message["content"])
                answer["error"] = answer["error"] or message["content"].endswith("isError=True")
                steps.append({"result": message["tool_call_id"], **answer})
        yield {"model": "claude-sonnet-4", "task": run["task_id"], "group": run["task_id"], "steps": steps}


def main():
    out = os.path.join(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data"), "runs")
    cache = os.path.join(out, "sources")
    os.makedirs(cache, exist_ok=True)
    fetch(cache)
    for convert in (mcpmark, livemcpbench):
        runs = list(convert(cache))
        with open(os.path.join(out, f"{convert.__name__}.json"), "w", encoding="utf-8") as f:
            json.dump(runs, f, ensure_ascii=False)
        calls = sum("call" in step for run in runs for step in run["steps"])
        print(f"{convert.__name__:14} {len({run['model'] for run in runs})} models {len(runs):4} runs {calls:6} calls")


if __name__ == "__main__":
    main()
