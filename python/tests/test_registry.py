"""server.json, the entry of the gateway in the official MCP Registry, fits the package that it starts."""

import json
import pathlib

tomllib = __import__("pytest").importorskip("tomllib")

ROOT = pathlib.Path(__file__).parents[2]
SERVER = json.loads((ROOT / "server.json").read_text(encoding="utf-8"))
[PACKAGE] = SERVER["packages"]
PROJECT = tomllib.loads((ROOT / "python/pyproject.toml").read_text(encoding="utf-8"))["project"]


def test_the_page_on_pypi_names_the_entry():
    # This is how the registry knows that the package and the entry belong together.
    assert f"<!-- mcp-name: {SERVER['name']} -->" in (ROOT / "python/README.md").read_text(encoding="utf-8")


def test_the_entry_has_the_version_of_the_package():
    assert SERVER["version"] == PACKAGE["version"] == PROJECT["version"]
    assert PACKAGE["identifier"] == PROJECT["name"]


def test_the_command_brings_what_the_gateway_needs():
    # A client starts `uvx ... toolcue@VERSION`, and that alone has no library for MCP.
    assert "mcp" in PROJECT["optional-dependencies"]
    given = {a["name"]: a["value"] for a in PACKAGE["runtimeArguments"]}
    assert given == {"--python": "3.13", "--with": f"toolcue[mcp]=={PROJECT['version']}"}


def test_the_registry_takes_the_description():
    assert len(SERVER["description"]) <= 100
