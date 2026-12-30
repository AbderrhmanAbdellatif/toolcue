"""How long to log the calls of an agent before you turn off what it did not use.

    python3 benchmark/runs.py                      (downloads the public runs, 23 MB)
    python3 benchmark/rights.py [DATA_DIR]         (default: benchmark/data, half a minute)

The gateway says with `--review` which tools were never used. What if you leave only the others on?
Here the runs of MCPMark, 127 tasks with five servers by six models, are put in an order drawn by
lot, 300 times. The first runs with a server say which of its tools stay on, and the later ones say
how many of their calls would then have been refused. Only calls that worked count.

Tasks of one group work with the same pages, files or tables. "New projects" are later runs of
groups that the first runs did not have. A model whose call is refused may find another way, so the
numbers are the most that can go wrong.
"""

import json
import os
import random
import sys
from collections import defaultdict
from statistics import mean

HERE = os.path.dirname(os.path.abspath(__file__))
FIRST = [5, 10, 20, 40, 80]
DRAWS = 300


def reads(server, tool):
    """Whether a tool only reads, by its name, because the runs do not have the definitions."""
    if server == "github":
        return tool.startswith(("get_", "list_", "search_"))
    if server == "notion":
        return tool.startswith(("API-get", "API-retrieve")) or tool in ("API-post-search", "API-post-database-query")
    if server == "playwright":
        return tool in ("browser_snapshot", "browser_take_screenshot", "browser_console_messages",
                        "browser_network_requests", "browser_wait_for")
    return tool not in ("execute_sql", "write_file", "edit_file", "move_file", "create_directory")


def worked(run):
    """The tools whose calls did not fail."""
    failed = {step["result"]: step["error"] for step in run["steps"] if "result" in step}
    return [step["call"].split("__", 2)[2] for step in run["steps"] if "call" in step and failed.get(step["id"]) is False]


def refused(runs, server, first, new_projects, reading_on, rng):
    """The % of the later calls that are refused, and the % of the later runs with such a call."""
    groups = sorted({run["group"] for run in runs})
    if new_projects:  # A group is done before the next one starts.
        place = {group: at for at, group in enumerate(rng.sample(groups, len(groups)))}
        order = sorted(rng.sample(runs, len(runs)), key=lambda run: place[run["group"]])
    else:
        order = rng.sample(runs, len(runs))
    past, later = order[:first], order[first:]
    if new_projects:
        known = {run["group"] for run in past}
        later = [run for run in later if run["group"] not in known]
    on = {tool for run in past for tool in run["used"]}
    is_off = lambda tool: tool not in on and not (reading_on and reads(server, tool))
    calls = [is_off(tool) for run in later for tool in run["used"]]
    return (100 * mean(calls), 100 * mean(any(map(is_off, run["used"])) for run in later)) if calls else None


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    servers = defaultdict(list)
    for run in json.load(open(os.path.join(folder, "runs", "mcpmark.json"), encoding="utf-8")):
        servers[run["task"].split("/")[0]].append({"group": run["group"], "used": worked(run)})
    for reading_on in (False, True):
        kept = "What was used, and everything that only reads" if reading_on else "Only what was used"
        print(f"\n### {kept} stays on: refused calls, % (runs with one, %)\n")
        print(f"| Later runs | Server | {' | '.join(f'after {first} runs' for first in FIRST)} |")
        print(f"|---|---|{'---:|' * len(FIRST)}")
        for new_projects in (False, True):
            title, rows = "new projects" if new_projects else "of all kinds", []
            for server, runs in servers.items():
                rng = random.Random(1)
                cells = []
                for first in FIRST:
                    draws = [refused(runs, server, first, new_projects, reading_on, rng) for _ in range(DRAWS)]
                    cells.append([mean(column) for column in zip(*filter(None, draws))])
                rows.append((server, cells))
            rows.append(("mean", [[mean(column) for column in zip(*cells)] for cells in zip(*(cells for _, cells in rows))]))
            for server, cells in rows:
                print(f"| {title} | {server} | {' | '.join(f'{calls:.1f} ({some:.0f})' for calls, some in cells)} |")


if __name__ == "__main__":
    main()
