"""Writes the tools of the public MCP servers that come with `toolcue check`.

    python3 benchmark/prepare.py
    python3 benchmark/servers.py [DATA_DIR]        (default: benchmark/data)
"""

import json
import os
import sys

from shared import HERE, read


def slim(schema):
    """The parts of a schema that a tool search reads: names, descriptions, texts to choose from."""
    if not isinstance(schema, dict):
        return {}
    own = {}
    if isinstance(schema.get("description"), str) and schema["description"].strip():
        own["description"] = schema["description"]
    if isinstance(schema.get("$ref"), str):
        own["$ref"] = schema["$ref"]
    if isinstance(schema.get("enum"), list) and (texts := [v for v in schema["enum"] if isinstance(v, str)]):
        own["enum"] = texts
    if isinstance(schema.get("items"), dict) and (items := slim(schema["items"])):
        own["items"] = items
    for key in ("anyOf", "oneOf", "allOf"):
        if isinstance(schema.get(key), list) and (variants := [v for v in map(slim, schema[key]) if v]):
            own[key] = variants
    for key in ("properties", "$defs", "definitions"):
        if isinstance(schema.get(key), dict):
            own[key] = {name: slim(value) for name, value in schema[key].items()}
    return own


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    servers = {}
    for tool in read(folder, "livemcpbench")["tools"]:
        servers.setdefault(tool["server"], {})[tool["name"]] = [tool["description"] or "", slim(tool["schema"])]
    lines = (f"  {json.dumps(server, ensure_ascii=False)}: {compact(tools)}" for server, tools in servers.items())
    with open(os.path.join(HERE, "..", "js", "data", "servers.json"), "w", encoding="utf-8") as file:
        file.write("{\n" + ",\n".join(lines) + "\n}\n")


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
