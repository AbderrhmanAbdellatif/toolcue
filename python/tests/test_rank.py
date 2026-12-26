from concurrent.futures import ThreadPoolExecutor
from datetime import date

import pytest
from toolcue._rank import KEPT, Learner, index_of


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


def test_forgets_the_tools_that_were_searched_first():
    first = Tools("Opens door 0.", "open")
    kept = first.kept()
    for number in range(1, KEPT):
        Tools(f"Opens door {number}.", "open").kept()
    assert first.kept() is kept
    for number in range(KEPT, 2 * KEPT):
        Tools(f"Opens door {number}.", "open").kept()
    assert first.kept() is not kept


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
    assert file.read_text(encoding="utf-8").splitlines() == [
        '{"request": "dinner with Tom", "name": "create_event"}',
        '{"request": "عشاء مع توم", "name": "create_event"}',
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
    assert file.read_text(encoding="utf-8").splitlines()[-1] == '{"request": "supper", "name": "create_event"}'


def test_searches_can_run_at_the_same_time():
    lists = [Tools(f"Paints room {number}.", "paint", "wash") for number in range(2 * KEPT)]
    learner = Learner()

    def work(number):
        learner.learn(f"color {number}", "paint")
        return lists[number % len(lists)].found("paint the room", learner._index_of)

    with ThreadPoolExecutor(8) as pool:
        assert all(found[0] == "paint" for found in pool.map(work, range(400)))
