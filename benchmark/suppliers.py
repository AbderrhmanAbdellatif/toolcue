"""Measure `Index.suppliers` on public requests that need several tools.

    pip install toolcue
    python3 benchmark/prepare.py                  (the data of the other benchmarks)
    python3 benchmark/suppliers.py [DATA_DIR]     (default: benchmark/data)

Every dataset is read from its own source, at the pinned revision below. Nothing
of them is run: tools written in Python are read from the syntax tree.

A request counts when every tool that it needs is found. Suppliers make the list
longer, so a plain search as many tools stands next to them. For a mean of 6.4 tools,
this is the share of the first 6 and four tenths of the way to that of the first 7.
The last column is the difference, with its 95% interval.

    python3 benchmark/suppliers.py judge SERVER TOOLS.json

compares the suppliers with the labels in `suppliers.json`, one parameter after the
other. TOOLS.json is the answer of that server to `tools/list`. A label is part of
a tool name, a parameter, and the tools that give it. No tool at all is an empty
list, and null stands for a parameter where either way is fine. The first label
that fits counts.
"""

import ast
import csv
import json
import os
import random
import re
import subprocess
import sys
import zipfile
from collections import defaultdict
from glob import glob

from toolcue import Index

SOURCES = {
    "restgpt": (
        "https://github.com/Yifan-Song793/RestGPT",
        "d99012860cb45323975bf5780152d7aa44f390f5",
        ["specs", "datasets"],
    ),
    "tau2": (
        "https://github.com/sierra-research/tau2-bench",
        "9daa383b5fe51615248e320759c86a9e100ba5fa",
        ["src/tau2/domains", "data/tau2/domains/airline", "data/tau2/domains/retail"],
    ),
    "workbench": (
        "https://github.com/olly-styles/WorkBench",
        "49c7dfd00c03d384ec59ea57374f50b766aa5613",
        ["src/tools", "data/processed/tasks_and_outcomes"],
    ),
    "mcpverse": (
        "https://github.com/hailsham/mcpverse",
        "995cc9eab953120c760b90d4e8e41ffa7fdc88f1",
        ["mcpverse/data"],
    ),
    "ultratool": (
        "https://github.com/JoeYing1019/UltraTool",
        "5d340adc26d5881725308398dd5dfc6441eb0156",
        ["data/English-dataset"],
    ),
}
HERE = os.path.dirname(os.path.abspath(__file__))
TYPES = {"str": "string", "int": "integer", "float": "number", "bool": "boolean", "dict": "object"}

csv.field_size_limit(10**9)


def fetch(cache):
    for name, (url, revision, folders) in SOURCES.items():
        path = os.path.join(cache, name)
        if os.path.isdir(os.path.join(path, ".git")):
            continue
        print("fetching", name, file=sys.stderr)
        os.makedirs(path)
        run = lambda *a: subprocess.run(["git", "-C", path, *a], check=True, stdout=subprocess.DEVNULL)
        run("init", "-q")
        run("remote", "add", "origin", url)
        run("sparse-checkout", "set", *folders)
        run("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", revision)
        run("checkout", "-q", "FETCH_HEAD")


def tool(name, server, description, properties, required, result=None):
    schema = {"type": "object", "properties": properties, "required": required}
    return {"name": name, "server": server, "description": description, "schema": schema, "result": result or {}}


def written_out(spec, node, seen=()):
    """The node with its references filled in, except where a part holds itself."""
    if isinstance(node, list):
        return [written_out(spec, part, seen) for part in node]
    if not isinstance(node, dict):
        return node
    place = node.get("$ref")
    if place is None:
        return {key: written_out(spec, part, seen) for key, part in node.items() if key not in ("example", "examples")}
    if place in seen or len(seen) > 5:
        return {}
    at = spec
    for key in place.removeprefix("#/").split("/"):
        at = at[key]
    return written_out(spec, at, (*seen, place))


def restbench(cache, name):
    """TMDB and Spotify, each operation of the OpenAPI file as one tool."""
    root = os.path.join(cache, "restgpt")
    spec = json.load(open(os.path.join(root, "specs", f"{name}_oas.json"), encoding="utf-8"))
    tools, at = [], {}
    for path, operations in spec["paths"].items():
        for method, one in operations.items():
            if method not in ("get", "post", "put", "delete"):
                continue
            properties, required = {}, []
            for param in written_out(spec, operations.get("parameters", []) + one.get("parameters", [])):
                if param.get("in") != "header":
                    about = param.get("description") or param.get("schema", {}).get("description") or ""
                    properties[param["name"]] = {**param.get("schema", {}), "description": about}
                    required += [param["name"]] * bool(param.get("required"))
            for param in re.findall(r"\{(\w+)\}", path):
                properties.setdefault(param, {"type": "string", "description": ""})
                required += [param] * (param not in required)
            schema = lambda part: part.get("content", {}).get("application/json", {}).get("schema", {})
            body = written_out(spec, schema(one.get("requestBody", {})))
            properties.update(body.get("properties", {}))
            good = next((r for code, r in one.get("responses", {}).items() if code.startswith("2")), {})
            result = written_out(spec, schema(written_out(spec, good)))
            about = (one.get("summary", "").strip() + ". " + (one.get("description") or "").strip()).strip(". ")
            at[f"{method.upper()} {path}"] = len(tools)
            own = one.get("operationId") or f"{method}_{path}"
            tools.append(tool(own, name, about, properties, required + body.get("required", []), result))
    requests = json.load(open(os.path.join(root, "datasets", f"{name}.json"), encoding="utf-8"))
    return tools, [(r["query"], [[at[s.strip()]] for s in r["solution"] if s.strip() in at]) for r in requests]


def bfcl(cache):
    """The turns of the multi-turn part of BFCL."""
    wheel = zipfile.ZipFile(glob(os.path.join(cache, "bfcl", "*.whl"))[0])
    read = lambda file: [json.loads(line) for line in wheel.read("bfcl_eval/data/" + file).decode().splitlines()]
    tools, at, requests = [], {}, []
    for api in ("gorilla_file_system", "math_api", "message_api", "posting_api", "ticket_api", "trading_bot",
                "travel_booking", "vehicle_control"):
        for t in read(f"multi_turn_func_doc/{api}.json"):
            at[t["name"]] = len(tools)
            about = re.sub(r"^This tool belongs to .*? Tool description: ", "", t["description"])
            tools.append({**tool(t["name"], api, about, {}, []), "schema": t["parameters"], "result": t["response"]})
    answers = {r["id"]: r["ground_truth"] for r in read("possible_answer/BFCL_v4_multi_turn_base.json")}
    for r in read("BFCL_v4_multi_turn_base.json"):
        for turn, calls in zip(r["question"], answers[r["id"]]):
            if turn:
                requests.append((turn[-1]["content"], [[at[re.match(r"\w+", call)[0]]] for call in calls]))
    return tools, requests


def models(path):
    """The fields of the Pydantic models in a file, as annotations and descriptions."""
    found = {}
    for node in ast.parse(open(path, encoding="utf-8").read()).body:
        if isinstance(node, ast.ClassDef):
            fields = found[node.name] = {}
            for base in node.bases:
                fields.update(found.get(ast.unparse(base), {}))
            for part in node.body:
                if isinstance(part, ast.AnnAssign):
                    words = part.value.keywords if isinstance(part.value, ast.Call) else []
                    texts = [w.value.value for w in words if w.arg == "description" and isinstance(w.value, ast.Constant)]
                    fields[part.target.id] = (ast.unparse(part.annotation), (texts or [""])[0])
    return found


def schema_of(annotation, known, depth=0):
    names = re.findall(r"[A-Za-z_]\w*", annotation)
    model = next((name for name in names if name in known), None)
    if model and depth < 4:
        fields = known[model].items()
        parts = {name: {**schema_of(kind, known, depth + 1), "description": about} for name, (kind, about) in fields}
        inner = {"type": "object", "properties": parts}
        return {"type": "array", "items": inner} if names[0] in ("List", "list") else inner
    kinds = {**TYPES, "list": "array", "List": "array"}
    return {"type": next((kinds[name] for name in names if name in kinds), "string")}


def tau(cache, domain):
    """The shop and the airline of tau2-bench. The request is the reason for the call."""
    root = os.path.join(cache, "tau2")
    code = os.path.join(root, "src", "tau2", "domains", domain)
    known, tools, at, requests = models(os.path.join(code, "data_model.py")), [], {}, []
    for node in ast.walk(ast.parse(open(os.path.join(code, "tools.py"), encoding="utf-8").read())):
        if not (isinstance(node, ast.FunctionDef) and "is_tool" in " ".join(map(ast.unparse, node.decorator_list))):
            continue
        text = ast.get_docstring(node) or ""
        notes = dict(re.findall(r"^\s*(\w+)(?: \([^)]*\))?: (.+)$", text, re.M))
        given = [a for a in node.args.args if a.arg != "self"]
        kind = lambda part: schema_of(ast.unparse(part) if part else "str", known)
        properties = {a.arg: {**kind(a.annotation), "description": notes.get(a.arg, "")} for a in given}
        required = [a.arg for a in given[: len(given) - len(node.args.defaults)]]
        about = re.split(r"\n\s*(?:Args|Returns|Raises):", text)[0].strip()
        at[node.name] = len(tools)
        tools.append(tool(node.name, f"tau_{domain}", about, properties, required, kind(node.returns)))
    for task in json.load(open(os.path.join(root, "data", "tau2", "domains", domain, "tasks.json"), encoding="utf-8")):
        steps = [step["name"] for step in task["evaluation_criteria"].get("actions") or []]
        needed = [[at[n]] for n in steps if n in at and n not in ("transfer_to_human_agents", "calculate")]
        story = task["user_scenario"]["instructions"]
        if isinstance(story, dict):
            requests.append((story["reason_for_call"], needed))
    return tools, requests


def workbench(cache):
    """Office tasks. A task with an id also needs the tool that finds it, since no person knows an 8-digit id."""
    root = os.path.join(cache, "workbench")
    finds = {"event_id": "calendar.search_events", "email_id": "email.search_emails",
             "task_id": "project_management.search_tasks",
             "customer_id": "customer_relationship_manager.search_customers"}
    tools, at, requests = [], {}, []
    for file in ("analytics", "calendar", "company_directory", "customer_relationship_manager", "email",
                 "project_management"):
        for node in ast.parse(open(os.path.join(root, "src", "tools", file + ".py"), encoding="utf-8").read()).body:
            marks = [d for d in getattr(node, "decorator_list", []) if ast.unparse(d).startswith("tool(")]
            if marks:
                full = marks[0].args[0].value
                server, name = full.split(".")
                given = [a.arg for a in node.args.args]
                about = lambda param: {"type": "string", "description": " ".join(map(str.capitalize, param.split("_")))}
                required = given[: len(given) - len(node.args.defaults)]
                at[full] = len(tools)
                tools.append(tool(name, server, ast.get_docstring(node), {p: about(p) for p in given}, required))
    for file in ("analytics", "calendar", "customer_relationship_manager", "email", "multi_domain",
                 "project_management"):
        path = os.path.join(root, "data", "processed", "tasks_and_outcomes", file + "_tasks_and_outcomes.csv")
        for row in csv.DictReader(open(path, encoding="utf-8")):
            needed = []
            for call in ast.literal_eval(row["outcome"]):
                call = ast.parse(call).body[0].value
                needed.append(ast.unparse(call.func).removesuffix(".func"))
                needed += [finds[k.arg] for k in call.keywords if k.arg in finds]
            requests.append((row["task"], [[at[name]] for name in needed]))
    return tools, requests


def mcpverse(cache, tools):
    """The tasks of MCPVerse whose tools are all in the catalog of LiveMCPBench."""
    by_name, requests = defaultdict(list), []
    for i, t in enumerate(tools):
        by_name[t["name"]].append(i)
    for file in ("mcpverse_time_invariant_v1.1.csv", "mcpverse_time_sensitive_v1.1.csv"):
        path = os.path.join(cache, "mcpverse", "mcpverse", "data", file)
        for row in csv.DictReader(open(path, encoding="utf-8-sig")):
            needed = []
            for full in filter(None, map(str.strip, re.split(r"\s*\+\s*|\n|,", row["tool"]))):
                server, _, name = re.sub(r"\s*\*\s*\w+$", "", full).rpartition("/")
                same = [i for i in by_name[name] if tools[i]["server"] == server]
                needed.append(same or by_name[name])
            if all(needed):
                requests.append((row["question"], needed))
    return requests


def ultratool(cache):
    """The tools of all tasks together. Their schemas do not say what is required, so everything counts as required."""
    path = os.path.join(cache, "ultratool", "data", "English-dataset", "test.json")
    text = open(path, encoding="utf-8").read()
    tasks = json.loads(text) if text.lstrip().startswith("[") else [json.loads(line) for line in text.splitlines()]
    tools, seen, by_name, requests = [], set(), defaultdict(list), []
    for task in tasks:
        for t in task["tools"]:
            if (t["name"], t.get("description")) not in seen:
                seen.add((t["name"], t.get("description")))
                properties = (t.get("arguments") or {}).get("properties") or {}
                by_name[t["name"]].append(len(tools))
                result = t.get("results")
                tools.append(tool(t["name"], "", t.get("description") or "", properties, list(properties), result))
    for task in tasks:
        names = {t["name"] for t in task["tools"]}
        calls = [name for step in task["plan"] for name in re.findall(r"([A-Za-z_]\w*)\(", step.get("tool") or "")]
        requests.append((task["question"], [by_name[name] for name in calls if name in names]))
    return tools, requests


def prepared(data, name):
    """A dataset of `prepare.py`."""
    found = json.load(open(os.path.join(data, name + ".json"), encoding="utf-8"))
    tools = [{**t, "server": t["server"] or "", "result": {}} for t in found["tools"]]
    return tools, [(q["q"], q["gold"]) for q in found["queries"]]


def finds_all(found, needed):
    left = list(needed)
    for one in found:
        hit = next((group for group in left if one in group), None)
        if hit is not None:
            left.remove(hit)
    return not left


def interval(values):
    """The 95% interval of a mean, from drawing the values again 4,000 times."""
    draw = random.Random(1)
    means = sorted(sum(draw.choices(values, k=len(values))) / len(values) for _ in range(4000))
    return means[100], means[3899]


def report(name, tools, requests):
    index, at = Index(), {}
    for i, t in enumerate(tools):
        definition = {"name": t["name"], "description": t["description"], "inputSchema": t["schema"]}
        index.add({**definition, "outputSchema": t["result"]}, server=t["server"])
        at[t["server"], t["name"]] = i
    place = lambda tool: at[tool.server, tool.name]
    longer, plain, shown = [], [], 0
    for request, needed in requests:
        hits = index.search(request, 10)
        both = [place(tool) for tool in [*hits[:5], *index.suppliers(hits[:5], 3)]]
        ranked = [place(tool) for tool in hits]
        longer.append(finds_all(both, needed))
        plain.append([finds_all(ranked[:size], needed) for size in range(10)])
        shown += len(both)
    size = shown / len(requests)
    low, rest = int(size), size % 1
    same = [found[low] + rest * (found[low + 1] - found[low]) for found in plain]
    least, most = interval([a - b for a, b in zip(longer, same)])
    share = lambda values: 100 * sum(values) / len(requests)
    five, more, as_many = share([found[5] for found in plain]), share(longer), share(same)
    difference = f"{more - as_many:+.1f} ({100 * least:+.1f} to {100 * most:+.1f})"
    row = [name, len(tools), len(requests), f"{five:.1f}", f"{more:.1f}", f"{size:.1f}", f"{as_many:.1f}", difference]
    print("| " + " | ".join(map(str, row)) + " |", flush=True)


def arguments(schema):
    """The object whose fields are the parameters: the schema, or the one object that it asks for."""
    shared = {"#/$defs/" + name: part for name, part in schema.get("$defs", {}).items()}
    while True:
        fields = [shared.get(part.get("$ref"), part) for part in schema.get("properties", {}).values()]
        if len(fields) != 1 or not fields[0].get("properties"):
            return schema
        schema = fields[0]


def judge(server, path):
    """How many parameters get the right supplier, a wrong one, or none although there is one."""
    labels = json.load(open(os.path.join(HERE, "suppliers.json"), encoding="utf-8"))[server]["labels"]
    tools = json.load(open(path, encoding="utf-8"))
    tools = tools.get("result", tools)["tools"] if isinstance(tools, dict) else tools
    index, right, wrong, missing = Index(), 0, 0, 0
    index.add(tools, server=server)
    for tool in tools:
        name, schema = tool["name"], arguments(tool["inputSchema"])
        required = schema.get("required") or []
        for param, about in schema.get("properties", {}).items():
            if required and param not in required:
                continue
            # The tool with this parameter alone, and one that is no object and needs nothing.
            only = {"properties": {param: about, "yes": {"type": "boolean"}}, "required": [param] if required else []}
            index.add({**tool, "inputSchema": only}, server=server)
            (hit,) = index.search(name, 1, lambda hit: hit.name == name)
            found = [s.name for s in index.suppliers([hit], 100) if s.needed_by == name]
            fitting = (given for part, label, given in labels if label == param and (part == "*" or part in name))
            expected = next(fitting, [])
            if expected is None or not found and not (required and expected):
                continue
            if found and found[0] in expected:
                right += 1
                continue
            wrong, missing = wrong + bool(found), missing + (not found)
            print(f"{name}: {param} from {found or 'no tool'}, should be {expected or 'no tool'}")
        index.add(tool, server=server)
    print(f"{right} right, {wrong} wrong, {missing} missing")


def main():
    if len(sys.argv) == 4 and sys.argv[1] == "judge":
        return judge(*sys.argv[2:])
    data = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    cache = os.environ.get("TOOLCUE_CACHE", os.path.join(data, "sources"))
    fetch(cache)
    small = {
        "TMDB": restbench(cache, "tmdb"),
        "Spotify": restbench(cache, "spotify"),
        "tau2, airline": tau(cache, "airline"),
        "tau2, shop": tau(cache, "retail"),
        "BFCL, turns": bfcl(cache),
        "LiveMCPBench": prepared(data, "livemcpbench"),
    }
    catalog, start = [], {}
    for name, (tools, _) in small.items():
        start[name] = len(catalog)
        catalog += tools
    moved = lambda requests, by: [(text, [[i + by for i in group] for group in needed]) for text, needed in requests]
    unique = lambda needed: [list(group) for group in dict.fromkeys(map(tuple, needed))]
    clean = lambda requests: [(text, unique(needed)) for text, needed in requests if needed]

    office, tasks = workbench(cache)
    tasks = clean(moved(tasks, len(catalog)))
    print("| Dataset | Tools | Requests | First 5 | And suppliers | Tools shown | Plain search, as many | Difference |")
    print("|---|---:|---:|---:|---:|---:|---:|---:|")
    report("WorkBench", catalog + office, tasks)
    report("WorkBench, only with an id", catalog + office, [task for task in tasks if len(task[1]) > 1])
    for name, (_, requests) in small.items():
        report(name, catalog, clean(moved(requests, start[name])))
    live = small["LiveMCPBench"][0]
    report("MCPVerse", catalog, clean(moved(mcpverse(cache, live), start["LiveMCPBench"])))
    for name, (tools, requests) in {"UltraTool": ultratool(cache), "OTS-MCP-1k": prepared(data, "ots_mcp_1k")}.items():
        report(name, tools, clean(requests))


if __name__ == "__main__":
    main()
