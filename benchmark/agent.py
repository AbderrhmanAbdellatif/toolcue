"""Ask a model for its tool searches, and see what toolcue finds with them.

    pip install toolcue
    python3 benchmark/prepare.py
    ANTHROPIC_API_KEY=... python3 benchmark/agent.py claude-haiku-5-5
    OPENAI_API_KEY=... python3 benchmark/agent.py gpt-6-luna --url https://api.openai.com/v1
    python3 benchmark/agent.py qwen3:8b --url http://localhost:11434/v1        (Ollama)

The model gets each request as an agent does, with one tool: `search_tools`, whose
parameter is described with HOW_TO_SEARCH. With --plain it is described as "What to
search for", which shows what the text is worth. That makes 415 calls with about 300
tokens to the model and 50 back; --first 20 takes only the first 20 requests of each set.

The answers go to searches-MODEL.json in the data folder, so that a run that was stopped
goes on where it was. To compare other searches with the same answers, run prepare.py
again with TOOLCUE_SEARCHES=path/to/searches-MODEL.json, and then the others with `agent`.
"""

import argparse
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from toolcue import HOW_TO_SEARCH, Index

HERE = os.path.dirname(os.path.abspath(__file__))
SYSTEM = "Most of your tools are not loaded. Before you answer, find and load the tools that you need with search_tools."
ABOUT = "Finds tools and loads them."
PLAIN = "What to search for."
SETS = ("ots_mcp_1k", "livemcpbench", "itc_all")


def post(url, headers, body):
    """The answer to a request, which is sent again when the server is busy."""
    data = json.dumps(body).encode()
    for wait in (2, 5, 15, 40, None):
        try:
            request = urllib.request.Request(url, data, {"content-type": "application/json", **headers})
            with urllib.request.urlopen(request, timeout=600) as answer:
                return json.load(answer)
        except urllib.error.HTTPError as error:
            if wait is None or error.code not in (408, 409, 429, 500, 502, 503, 529):
                sys.exit(f"{url}: {error.code} {error.read().decode(errors='replace')[:500]}")
        time.sleep(wait)


def lines_of(arguments):
    """The searches in the arguments of a call. A small model can write a list, or no JSON at all."""
    if isinstance(arguments, str):
        try:
            arguments = json.loads(arguments)
        except ValueError:
            return []
    query = arguments.get("query") if isinstance(arguments, dict) else None
    parts = query if isinstance(query, list) else [query or ""]
    return [line for part in parts for line in str(part).splitlines() if line.strip()]


def ask(options, request):
    """What the model searches for, one search in each item."""
    about = PLAIN if options.plain else HOW_TO_SEARCH
    schema = {"type": "object", "properties": {"query": {"type": "string", "description": about}}, "required": ["query"]}
    if options.url:
        body = {
            "model": options.model,
            "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": request}],
            "tools": [{"type": "function", "function": {"name": "search_tools", "description": ABOUT, "parameters": schema}}],
        }
        key = os.environ.get("OPENAI_API_KEY", "none")
        answer = post(options.url.rstrip("/") + "/chat/completions", {"authorization": f"Bearer {key}"}, body)
        calls = answer["choices"][0]["message"].get("tool_calls") or []
        found = [call["function"]["arguments"] for call in calls]
    else:
        body = {
            "model": options.model,
            "max_tokens": 4000,
            "system": SYSTEM,
            "messages": [{"role": "user", "content": request}],
            "tools": [{"name": "search_tools", "description": ABOUT, "input_schema": schema}],
        }
        headers = {"x-api-key": os.environ["ANTHROPIC_API_KEY"], "anthropic-version": "2023-06-01"}
        base = os.environ.get("ANTHROPIC_BASE_URL", "https://api.anthropic.com")
        answer = post(base.rstrip("/") + "/v1/messages", headers, body)
        found = [part["input"] for part in answer["content"] if part["type"] == "tool_use"]
    return [line for arguments in found for line in lines_of(arguments)]


def index_of(tools):
    """An index, and the place in the list for each server and name."""
    index, places = Index(), {}
    for place, tool in enumerate(tools):
        server = tool["server"] or ""
        while (server, tool["name"]) in places:
            server += "#"
        places[server, tool["name"]] = place
        index.add({"name": tool["name"], "description": tool["description"], "inputSchema": tool["schema"]}, server)
    return index, places


def score(found, needed):
    """nDCG@10, and whether every needed tool is in the first 5."""
    left, places = list(needed), []
    for place, tool in enumerate(found[:10]):
        match = next((same for same in left if tool in same), None)
        if match:
            left.remove(match)
            places.append(place)
    gain = lambda place: 1 / math.log2(place + 2)
    return sum(map(gain, places)) / sum(map(gain, range(min(10, len(needed))))), sum(p < 5 for p in places) == len(needed)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("model")
    parser.add_argument("--url", help="of an API in the format of OpenAI. Without it, the API of Anthropic is asked")
    parser.add_argument("--plain", action="store_true", help="do not tell the model how to search")
    parser.add_argument("--first", type=int, help="only so many requests of each set")
    parser.add_argument("--parallel", type=int, default=4, help="calls at the same time (4)")
    parser.add_argument("--data", default=os.path.join(HERE, "data"), help="the folder that prepare.py filled")
    options = parser.parse_args()

    name = re.sub(r"[^\w.-]+", "-", options.model) + ("-plain" if options.plain else "")
    path = os.path.join(options.data, f"searches-{name}.json")
    kept = {"model": options.model, "told": PLAIN if options.plain else HOW_TO_SEARCH, "searches": {}}
    if os.path.exists(path):
        kept = json.load(open(path, encoding="utf-8"))
    asked = json.load(open(os.path.join(HERE, "searches.json"), encoding="utf-8"))["searches"]

    print(f"| {options.model} | Requests | nDCG@10: the request itself | its searches | Every tool in 5: the request itself | its searches |")
    print("|---|---:|---:|---:|---:|---:|")
    for name in SETS:
        data = json.load(open(os.path.join(options.data, name + ".json"), encoding="utf-8"))
        places = list(asked[name])[: options.first]
        requests = {place: data["queries"][int(place)] for place in places}
        searches = kept["searches"].setdefault(name, {})
        new = [place for place in places if place not in searches]
        with ThreadPoolExecutor(options.parallel) as pool:
            for place, lines in zip(new, pool.map(lambda place: ask(options, requests[place]["q"]), new)):
                searches[place] = lines
                with open(path, "w", encoding="utf-8") as file:
                    json.dump(kept, file, ensure_ascii=False, indent=0)
        index, at = index_of(data["tools"])
        rows = []
        for place, request in requests.items():
            for hits in (index.search(request["q"], 10), index.search_all(searches[place], 10)):
                rows.append(score([at[hit.server, hit.name] for hit in hits], request["gold"]))
        mean = lambda rows, part: 100 * sum(row[part] for row in rows) / len(rows)
        cells = [mean(rows[which::2], part) for part in (0, 1) for which in (0, 1)]
        print(f"| {name} | {len(places)} | {' | '.join(f'{cell:.1f}' for cell in cells)} |", flush=True)
    silent = sum(not lines for lines in (l for s in kept["searches"].values() for l in s.values()))
    print(f"\nThe searches are in {path}. For {silent} requests, the model searched for nothing.")


if __name__ == "__main__":
    main()
