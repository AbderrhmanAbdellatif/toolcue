import json
import os
import stat
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import pytest
from toolcue import _rank
from toolcue._rank import KEPT, Learner, forget_lessons, index_of, read_lessons, write_lesson


class Tools:
    """Tools of a framework, which counts how often they are read."""

    def __init__(self, about, *names):
        self.tools = [(name, about, {"properties": {"to": {"description": "Who gets it"}}}) for name in names]
        self.reads = 0

    def kept(self, of=index_of):
        return of(self.tools, self.read)

    def read(self):
        self.reads += 1
        return [{"name": name, "description": about, "inputSchema": schema} for name, about, schema in self.tools]

    def found(self, request, of=index_of):
        return [hit.name for hit in self.kept(of).index.search(request)]


def test_tools_are_read_once():
    tools = Tools("Sends a letter.", "send")
    first = tools.kept()
    assert tools.kept() is first and tools.reads == 1


def test_new_objects_that_say_the_same_have_the_same_index():
    first, second = Tools("Posts a note.", "post"), Tools("Posts a note.", "post")
    assert first.kept() is second.kept() and second.reads == 0
    # Some tools can only be compared after they were read.
    old, new = [object()], [object()]
    assert index_of(old, first.read) is index_of(new, second.read) is index_of(new, second.read)
    assert second.reads == 1


def test_sees_a_change_inside_of_a_schema():
    tools = Tools("Rings a bell.", "ring")
    assert tools.found("doorman") == []
    tools.tools[0][2]["properties"]["to"]["description"] = "The doorman"
    assert tools.found("doorman") == ["ring"]


def test_forgets_the_tools_that_were_searched_first(monkeypatch):
    def is_forgotten_after(others, *names):
        first = Tools("Opens door 0.", *names)
        kept = first.kept()
        for number in range(1, others + 1):
            Tools(f"Opens door {number}.", *names).kept()
        return first.kept() is not kept

    # A list for each of two hundred users is not made again for each search.
    assert not is_forgotten_after(199, "open", "close")
    assert is_forgotten_after(200, "open", "close")
    # The last ones are kept, however many tools they have.
    monkeypatch.setattr(_rank, "KEPT_TOOLS", 1000)
    assert not is_forgotten_after(9, "open", "shut")
    assert is_forgotten_after(10, "open", "shut")
    names = [f"open_{number}" for number in range(200)]
    assert not is_forgotten_after(KEPT - 1, *names)
    assert is_forgotten_after(KEPT, *names)


@pytest.mark.parametrize("value", [date(2026, 12, 31), float("inf"), {1, 2}])
def test_takes_values_that_json_does_not_have(value):
    tools = Tools("Books a room.", "book")
    tools.tools[0][2]["default"] = value
    assert tools.found("book a room") == ["book"]


def test_a_lesson_counts_for_tools_that_come_later():
    learner = Learner()
    tools = Tools("Adds an event.", "create_event")
    assert tools.found("dinner with Anna", learner._index_of) == []
    learner.learn("dinner with Tom", "create_event")
    assert tools.found("dinner with Anna", learner._index_of) == ["create_event"]
    assert Tools("Adds an entry.", "create_event").found("dinner", learner._index_of) == ["create_event"]
    learner.learn("lunch", "create_event")
    assert tools.found("lunch", learner._index_of) == ["create_event"]
    assert tools.found("dinner") == [], "others do not know what it learned"


def test_keeps_its_lessons_in_a_file(tmp_path):
    file = tmp_path / "lessons.jsonl"
    tools = Tools("Adds an event.", "create_event")
    first = Learner()
    first.learn("lunch with Anna", "create_event")  # before it had a file
    first.keep(file)
    first.learn("dinner with Tom", "create_event")
    first.learn("عشاء مع توم", "create_event")
    today = date.today().isoformat()
    assert file.read_text(encoding="utf-8").splitlines() == [
        f'{{"request": "dinner with Tom", "name": "create_event", "day": "{today}"}}',
        f'{{"request": "عشاء مع توم", "name": "create_event", "day": "{today}"}}',
    ]
    with file.open("a", encoding="utf-8") as cut:
        cut.write('[]\n\n{"name": "create_event"}\n{"request": "a line that was c')

    second = Learner()
    assert tools.found("dinner", second._index_of) == []
    second.keep(str(file))
    assert tools.found("dinner", second._index_of) == ["create_event"]
    assert tools.found("عشاء", second._index_of) == ["create_event"]
    assert tools.found("lunch", second._index_of) == []
    second.learn("supper", "create_event")
    assert file.read_text(encoding="utf-8").splitlines()[-1].startswith('{"request": "supper", "name": "create_event"')


@pytest.mark.skipif(os.name != "posix", reason="Windows has other rules for who may read a file")
def test_nobody_else_can_read_the_lessons(tmp_path):
    file = tmp_path / "lessons.jsonl"
    write_lesson(file, "dinner with Tom", "create_event")
    assert stat.S_IMODE(file.stat().st_mode) == 0o600


def test_forgets_old_lessons(tmp_path):
    file = tmp_path / "lessons.jsonl"
    forget_lessons(file, 30)  # There is nothing to forget yet.
    assert not file.exists()
    days = {"old": 31, "month": 30, "new": 0}
    lines = [{"request": name, "name": "a", "day": str(date.today() - timedelta(days=ago))} for name, ago in days.items()]
    without_day = '{"request": "before lessons had a day", "name": "a"}'
    file.write_text("\n".join([without_day, "a cut li", *map(json.dumps, lines)]), encoding="utf-8")
    forget_lessons(file, 30)
    write_lesson(file, "later", "a")
    assert [request for request, _, _ in read_lessons(file)] == ["month", "new", "later"]
    assert [found.name for found in tmp_path.iterdir()] == ["lessons.jsonl"]


def test_searches_can_run_at_the_same_time():
    lists = [Tools(f"Paints room {number}.", "paint", "wash") for number in range(2 * KEPT)]
    learner = Learner()

    def work(number):
        learner.learn(f"color {number}", "paint")
        return lists[number % len(lists)].found("paint the room", learner._index_of)

    with ThreadPoolExecutor(8) as pool:
        assert all(found[0] == "paint" for found in pool.map(work, range(400)))
