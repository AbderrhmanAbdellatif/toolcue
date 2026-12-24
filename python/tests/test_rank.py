from itertools import product

from toolcue._rank import index_of, rank


def tools(*names):
    return index_of([{"name": name} for name in names])


def test_one_query_ranks_like_the_index():
    assert rank(tools("read_mail", "send_mail", "create_event"), ["send mail"]) == ["send_mail", "read_mail"]


def test_queries_of_one_word_work_together():
    parts = [("get", "set", "list"), ("user", "group", "role"), ("name", "photo", "email")]
    names = ["_".join(words) for words in product(*parts)]
    for name in names:
        assert rank(tools(*names), name.split("_"))[0] == name


def test_a_short_query_is_not_lost_behind_a_long_one():
    found = rank(
        tools("book_flights", "book_hotels", "book_cars", "book_tours", "book_tickets", "read_mail"),
        ["book flights, hotels, cars, tours and tickets for a trip", "mail"],
    )
    assert "read_mail" in found[:3]


def test_an_exact_name_comes_first():
    found = rank(tools("read_file", "open_document", "close_document"), ["read a file", "file reader", "openDocument"])
    assert found[0] == "open_document"


def test_nothing_to_find():
    assert rank(tools(), ["mail"]) == []
    assert rank(tools("create_event"), ["mail"]) == []
