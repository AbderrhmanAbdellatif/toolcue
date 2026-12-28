"""Download the public tool search datasets and convert them to one format.

    python3 benchmark/prepare.py [OUT_DIR]        (default: benchmark/data)

Needs git, pip and an internet connection. Every dataset is read from its own
source, at the pinned revision below. Only a small Arabic sample is kept here.

Output, one JSON file per dataset:

    {"name": ..., "role": "dev" | "test",
     "tools":   [{"name", "server", "description", "schema"}],
     "queries": [{"q": ..., "gold": [[i, ...], ...]}]}

Each entry of "gold" is one tool the request needs, given as the list of tools
that are accepted for it (more than one when tools are interchangeable).

itc_all also has "past", the requests of its own training part in the same form,
and "other_script" says for each request whether its needed tool is described in
another script.

livemcp_agent holds the tool searches of an agent that LiveMCPBench recorded, each
with all the tools that its task needs as one entry of "gold". "shown" are the tools
that the agent got, and "first" marks the first search of a task. "sessions" has all
that it said, searched for and called, with the number of the task in livemcpbench.

The sets that end in _searches have, in "q", what a model wrote for the requests of
another set, one search in each line, and the requests themselves in "request". They
come from searches.json, or from the file that TOOLCUE_SEARCHES names. agent.py asks
any model for such a file.
"""

import ast
import csv
import json
import os
import random
import re
import subprocess
import sys
import unicodedata
import zipfile
from glob import glob

SOURCES = {
    "livemcp": ("https://github.com/icip-cas/LiveMCPBench", "36a51a1065dda49c1e503b87edf33a1e0b331a74"),
    "metatool": ("https://github.com/HowieHwong/MetaTool", "35e81bb7576826e980c80fed8f8c0a2b4a1e6fbb"),
    "sealtools": ("https://github.com/fairyshine/Seal-Tools", "ce753ecd60ed08dd376984035de531ab8421f1c6"),
    "mftr": ("https://github.com/LittleDinoC/MFTR", "c3f4d40a560a3017200141c3de0fff66e2dcbe8f"),
    "opentoolsearch": ("https://github.com/ai3inc/opentoolsearch", "7da656db3e57de95fb2bf5a89052430fb3dfdd46"),
    "acebench": ("https://github.com/ACEBench/ACEBench", "56dd66cf6439b0d9655ee1b353e4cd745c6f664e"),
    "itc": ("https://github.com/QingChengLineOne/International-Tool-Calling-ITC-dataset", "8f268de82b03d70657a524743ea4939d7bd375c6"),
}
BFCL = "bfcl-eval==2026.3.23"
HERE = os.path.dirname(os.path.abspath(__file__))


def fetch(cache):
    os.makedirs(cache, exist_ok=True)
    for name, (url, rev) in SOURCES.items():
        path = os.path.join(cache, name)
        if os.path.isdir(os.path.join(path, ".git")):
            continue
        print("fetching", name)
        os.makedirs(path)
        run = lambda *a: subprocess.run(["git", "-C", path, *a], check=True, stdout=subprocess.DEVNULL)
        run("init", "-q")
        run("remote", "add", "origin", url)
        run("fetch", "-q", "--depth", "1", "origin", rev)
        run("checkout", "-q", "FETCH_HEAD")
    wheels = os.path.join(cache, "bfcl")
    if not glob(os.path.join(wheels, "*.whl")):
        print("fetching bfcl")
        subprocess.run(
            [sys.executable, "-m", "pip", "download", "-q", "--no-deps", "--python-version", "3.11",
             "--only-binary", ":all:", BFCL, "-d", wheels],
            check=True,
        )


def obj(properties):
    return {"type": "object", "properties": properties}


def bfcl(cache):
    z = zipfile.ZipFile(glob(os.path.join(cache, "bfcl", "*.whl"))[0])
    names = z.namelist()
    read = lambda n: [json.loads(l) for l in z.read(n).decode().splitlines() if l.strip()]
    written = ["simple_python", "multiple", "parallel", "parallel_multiple"]
    live = ["live_simple", "live_multiple", "live_parallel", "live_parallel_multiple"]
    longest, queries = {}, {"written": [], "live": []}
    for cat in written + live:
        file = f"BFCL_v4_{cat}.json"
        question = next(n for n in names if n.endswith("/" + file) and "possible_answer" not in n)
        answer = next(n for n in names if n.endswith("possible_answer/" + file))
        truth = {r["id"]: r["ground_truth"] for r in read(answer)}
        for r in read(question):
            local = {f["name"] for f in r["function"]}
            for f in r["function"]:
                old = longest.get(f["name"])
                if old is None or len(json.dumps(f)) > len(json.dumps(old)):
                    longest[f["name"]] = f
            gold = sorted({k for call in truth[r["id"]] for k in call if k in local})
            turn = r["question"][0] if isinstance(r["question"][0], list) else r["question"]
            text = " ".join(m["content"] for m in turn if m["role"] == "user").strip()
            if gold and text:
                queries["live" if cat in live else "written"].append((text, gold))
    order = {n: i for i, n in enumerate(longest)}
    tools = [{"name": n, "server": None, "description": f.get("description", ""), "schema": f.get("parameters", {})}
             for n, f in longest.items()]
    for part, role in (("written", "dev"), ("live", "test")):
        yield {"name": f"bfcl_{part}", "role": role, "tools": tools,
               "queries": [{"q": q, "gold": [[order[g]] for g in gold]} for q, gold in queries[part]]}


def sealtools(cache):
    root = os.path.join(cache, "sealtools", "Seal-Tools_Dataset")
    read = lambda f: [json.loads(l) for l in open(os.path.join(root, f), encoding="utf-8")]
    raw = read("tool.jsonl")
    order = {t["api_name"]: i for i, t in enumerate(raw)}
    tools = [{"name": t["api_name"], "server": None, "description": t["api_description"], "schema": obj(t["parameters"])}
             for t in raw]
    for file, name, role in (("dev.jsonl", "seal_dev", "dev"), ("test_out_domain.jsonl", "seal_test", "test")):
        queries = []
        for r in read(file):
            gold = sorted({order[c["api"]] for c in r["calling"] if c["api"] in order})
            if gold:
                queries.append({"q": r["query"], "gold": [[g] for g in gold]})
        yield {"name": name, "role": role, "tools": tools, "queries": queries}


def metatool(cache):
    root = os.path.join(cache, "metatool", "dataset")
    text = json.load(open(os.path.join(root, "big_tool_des.json"), encoding="utf-8"))
    text = {**json.load(open(os.path.join(root, "plugin_des.json"), encoding="utf-8")), **text}
    order = {n: i for i, n in enumerate(text)}
    tools = [{"name": n, "server": None, "description": d, "schema": obj({})} for n, d in text.items()]
    rows = list(csv.reader(open(os.path.join(root, "data", "all_clean_data.csv"), encoding="utf-8")))[1:]
    rows = random.Random(7).sample(rows, 2000)
    yield {"name": "metatool_single", "role": "dev", "tools": tools,
           "queries": [{"q": q, "gold": [[order[t]]]} for q, t in rows]}
    multi = json.load(open(os.path.join(root, "data", "multi_tool_query_golden.json"), encoding="utf-8"))
    yield {"name": "metatool_multi", "role": "test", "tools": tools,
           "queries": [{"q": r["query"], "gold": [[order[t]] for t in sorted(set(r["tool"]))]} for r in multi]}


def livemcp(cache):
    root = os.path.join(cache, "livemcp")
    servers = json.load(open(os.path.join(root, "tools", "LiveMCPTool", "tools.json"), encoding="utf-8"))
    tools, by_name = [], {}
    for server in servers:
        for key, entry in server["tools"].items():
            for t in entry["tools"]:
                by_name.setdefault(t["name"], []).append(len(tools))
                tools.append({"name": t["name"], "server": key, "description": t.get("description") or "",
                              "schema": t.get("inputSchema") or {}})
    queries = []
    for r in json.load(open(os.path.join(root, "annotated_data", "all_annotations.json"), encoding="utf-8")):
        lines = [re.sub(r"^\s*\d+[.)]\s*", "", l).strip() for l in r["Annotator Metadata"]["Tools"].split("\n")]
        gold = [by_name[l] for l in dict.fromkeys(lines) if l in by_name]
        if gold:
            queries.append({"q": r["Question"], "gold": gold})
    yield {"name": "livemcpbench", "role": "test", "tools": tools, "queries": queries}


def livemcp_agent(cache):
    """An agent with Claude Sonnet 4 searched for "server: ..., tool: ..." and got three tools from an embedding model."""
    bench = next(livemcp(cache))
    needed = {r["q"].strip(): sorted({i for g in r["gold"] for i in g}) for r in bench["queries"]}
    places = {(t["server"].replace("_", " "), t["name"]): i for i, t in enumerate(bench["tools"])}
    tasks = {r["q"].strip(): i for i, r in enumerate(bench["queries"])}
    queries, sessions = [], []
    path = os.path.join(cache, "livemcp", "baseline", "output", "claude-sonnet-4-20250514_Qwen3-Embedding-0.6B.json")
    for run in json.load(open(path, encoding="utf-8")):
        calls, first, steps = {}, True, []
        for message in run["messages"] if run["Question"].strip() in needed else []:
            calls.update({c["id"]: c["function"] for c in message.get("tool_calls") or []})
            call = calls.get(message.get("tool_call_id"), {})
            shown = re.findall(r"server_name: (.+?)\\n\s+tool_name: (.+?)\\n", message["content"] or "")
            if message["role"] == "assistant" and message["content"]:
                steps.append({"said": message["content"]})
            if call.get("name") == "route" and shown:
                parts = re.findall(r"(?m)^(?:server|tool): *(.+)$", json.loads(call["arguments"])["query"])
                queries.append({"q": ". ".join(parts), "gold": [needed[run["Question"].strip()]], "first": first,
                                "shown": [places[server.replace("_", " "), name] for server, name in shown]})
                steps.append({"search": queries[-1]["q"], "shown": queries[-1]["shown"]})
                first = False
            if call.get("name") == "execute-tool":
                own = json.loads(call["arguments"])
                if (at := (str(own.get("server_name")).replace("_", " "), own.get("tool_name"))) in places:
                    steps.append({"call": places[at]})
        if steps:
            sessions.append({"task": tasks[run["Question"].strip()], "steps": steps})
    yield {**bench, "name": "livemcp_agent", "queries": queries, "sessions": sessions}


def ots(cache):
    root = os.path.join(cache, "opentoolsearch", "benchmarks")
    b = json.load(open(os.path.join(root, "ots-mcp-1k", "bench.json"), encoding="utf-8"))
    order = {t["id"]: i for i, t in enumerate(b["tools"])}
    tools = [{"name": t["api_name"], "server": None, "description": t["description"], "schema": t["parameters"]}
             for t in b["tools"]]
    accepted = lambda g: [order[g]] + [order[e] for e in b["equiv"].get(g, []) if e in order and e != g]
    yield {"name": "ots_mcp_1k", "role": "test", "tools": tools,
           "queries": [{"q": q["query"], "gold": [accepted(g) for g in q["gold"]]} for q in b["questions"]]}


def toolret(cache):
    root = os.path.join(cache, "mftr", "dataset", "from_toolret")
    for folder, role in (("apigen", "dev"), ("toolbench", "test"), ("apibank", "test"), ("toolink", "test"),
                         ("gorilla-huggingface", "test")):
        raw = json.load(open(os.path.join(root, folder, "tools.json"), encoding="utf-8"))
        tools = []
        for t in raw:
            d = t["documentation"]
            props = {}
            for key in ("parameters", "required_parameters", "optional_parameters"):
                p = d.get(key)
                if isinstance(p, dict):
                    props.update({k: v if isinstance(v, dict) else {"description": str(v)} for k, v in p.items()})
                elif isinstance(p, list):
                    props.update({e["name"]: {"description": str(e.get("description") or "")}
                                  for e in p if isinstance(e, dict) and e.get("name")})
            extra = [str(d[k]) for k in ("functionality", "domain", "category_name") if d.get(k)]
            text = " ".join([str(d.get("description") or "").strip()] + extra).strip()
            tools.append({"name": str(d.get("name") or t["id"]), "server": None, "description": text, "schema": obj(props)})
        order = {t["id"]: i for i, t in enumerate(raw)}
        queries = []
        for r in json.load(open(os.path.join(root, folder, "queries.json"), encoding="utf-8")):
            gold = sorted({order[l["id"]] for l in r["labels"] if l.get("id") in order and l.get("relevance", 1) > 0})
            if gold:
                queries.append({"q": r["query"], "gold": [[g] for g in gold]})
        yield {"name": "toolret_" + folder.split("-")[0], "role": role, "tools": tools, "queries": queries}


def acebench(cache):
    root = os.path.join(cache, "acebench", "data_all", "data_zh")
    read = lambda *path: [json.loads(l) for l in open(os.path.join(root, *path), encoding="utf-8") if l.strip()]
    tools, order, queries = [], {}, []
    for part in ("atom_bool", "atom_enum", "atom_list", "atom_number", "atom_object_deep", "atom_object_short",
                 "single_turn_single_function", "single_turn_parallel_function"):
        file = f"data_normal_{part}.json"
        truth = {r["id"]: r["ground_truth"] for r in read("possible_answer", file)}
        for r in read(file):
            local = {t["name"] for t in r["function"]}
            for t in r["function"]:
                if t["name"] not in order:
                    order[t["name"]] = len(tools)
                    tools.append({"name": t["name"], "server": None, "description": t.get("description") or "",
                                  "schema": t.get("parameters") or {}})
            calls = truth[r["id"]] if isinstance(truth[r["id"]], list) else [truth[r["id"]]]
            gold = {n if n in local else re.sub(r"_\d+$", "", n) for call in calls for n in call}
            turns = re.split(r"(?:^|\n)\s*(user|system)\s*:", r["question"])
            text = " ".join(t.strip() for who, t in zip(turns[1::2], turns[2::2]) if who == "user")
            queries.append({"q": text, "gold": [[order[n]] for n in sorted(gold)]})
    yield {"name": "acebench_zh", "role": "test", "tools": tools, "queries": queries}


CHINESE = re.compile("[\u4e00-\u9fff]").search


def itc(cache):
    tools, order, names, queries = [], {}, {}, []
    for task in json.load(open(os.path.join(cache, "itc", "dataset", "test", "tool_call_test.json"), encoding="utf-8")):
        listed = task["system"].split("JSON format)", 1)[1].split("Please strictly follow", 1)[0]
        local = {}
        for t in ast.literal_eval(listed.strip()):
            name, text = str(t.get("api_name")), str(t.get("api_description") or "")
            if (name, text) not in order:
                names[name] = names.get(name, 0) + 1
                params = (t.get("required_parameters") or []) + (t.get("optional_parameters") or [])
                order[name, text] = len(tools)
                tools.append({"name": name if names[name] == 1 else f"{name}_{names[name]}", "server": None,
                              "description": text,
                              "schema": obj({str(p.get("name")): {"description": str(p.get("description") or "")}
                                             for p in params if isinstance(p, dict)})})
            local[name] = order[name, text]
        request, answer = task["conversations"][0]["content"], task["conversations"][-1]["content"]
        action = re.search(r'"Action"\s*:\s*"\[(.*)\]"', answer, re.S)
        gold = [i for n, i in local.items()
                if action and re.search(r"(?:^|[,\s])" + re.escape(n) + r"\s*\(", action.group(1))]
        if gold and CHINESE(request) and all(CHINESE(tools[i]["description"]) for i in gold):
            queries.append({"q": request, "gold": [[i] for i in gold]})
    yield {"name": "itc_zh", "role": "test", "tools": tools, "queries": queries}


def script(text):
    names = [unicodedata.name(c, "").split(" ")[0] for c in text if c.isalpha()]
    return max(sorted(set(names)), key=names.count, default="")


def other_script(request, tool):
    """Do they share no script? A Chinese request stays Chinese when it has a web address in it."""
    return script(request) != script(tool) and not (CHINESE(request) and CHINESE(tool))


def itc_all(cache):
    """All languages, with the training part as earlier requests. Tools with the same name and text are one."""
    tools, order, parts = [], {}, {"train": [], "test": []}
    for part, queries in parts.items():
        path = os.path.join(cache, "itc", "dataset", part, f"tool_call_{part}.json")
        for task in json.load(open(path, encoding="utf-8")):
            listed = task["system"].split("JSON format)", 1)[1].split("Please strictly follow", 1)[0]
            local = []
            for t in ast.literal_eval(listed.strip()):
                name = str(t.get("api_name") or t.get("name") or "")
                text = str(t.get("api_description") or t.get("description") or "")
                if (name, text) not in order:
                    params = t.get("parameters") if isinstance(t.get("parameters"), dict) else {}
                    for p in (t.get("required_parameters") or []) + (t.get("optional_parameters") or []):
                        if isinstance(p, dict):
                            params[str(p.get("name"))] = {"description": str(p.get("description") or "")}
                    order[name, text] = len(tools)
                    tools.append({"name": name, "server": None, "description": text,
                                  "schema": params if "properties" in params else obj(params)})
                local.append(order[name, text])
            request, answer = task["conversations"][0]["content"], task["conversations"][-1]["content"]
            action = re.search(r'"Action"\s*:\s*"\[(.*)\]"', answer, re.S)
            called = [i for i in local if action and
                      re.search(r"(?:^|[,\s])" + re.escape(tools[i]["name"]) + r"\s*\(", action.group(1))]
            if called:
                other = other_script(request, tools[called[0]]["description"])
                queries.append({"q": request, "gold": [[i] for i in dict.fromkeys(called)], "other_script": other})
    yield {"name": "itc_all", "role": "test", "tools": tools, "past": parts["train"], "queries": parts["test"]}


def searches(cache):
    path = os.environ.get("TOOLCUE_SEARCHES", os.path.join(HERE, "searches.json"))
    written = json.load(open(path, encoding="utf-8"))["searches"]
    for convert in (ots, livemcp, itc_all):
        data = next(convert(cache))
        queries = [{**data["queries"][int(at)], "request": data["queries"][int(at)]["q"], "q": "\n".join(lines)}
                   for at, lines in written.get(data["name"], {}).items()]
        yield {"name": data["name"] + "_searches", "role": "test", "tools": data["tools"], "queries": queries}


def arabic(cache):
    sample = json.load(open(os.path.join(HERE, "arabic.json"), encoding="utf-8"))
    for role in ("dev", "test"):
        yield {"name": f"arabic_{role}", "role": role, "tools": sample["tools"], "queries": sample[role]}


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    cache = os.environ.get("TOOLCUE_CACHE", os.path.join(out, "sources"))
    fetch(cache)
    os.makedirs(out, exist_ok=True)
    for convert in (bfcl, sealtools, metatool, livemcp, livemcp_agent, ots, toolret, acebench, itc, itc_all, searches,
                    arabic):
        for data in convert(cache):
            with open(os.path.join(out, data["name"] + ".json"), "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False)
            n = len(data["queries"])
            need = sum(len(q["gold"]) for q in data["queries"]) / n
            words = sum(len(q["q"].split()) for q in data["queries"]) / n
            print(f'{data["name"]:22} {data["role"]:5} {len(data["tools"]):>6} tools {n:>5} requests '
                  f'{need:4.1f} tools per request {words:5.0f} words')


if __name__ == "__main__":
    main()
