use toolcue::{Hit, Index, Tool, HOW_TO_SEARCH};

fn office() -> Index {
    [
        ("calendar", "create_event", "Add an event to the calendar."),
        ("calendar", "list_events", "Show the events of a day."),
        ("mail", "send_email", "Send a message to people."),
        ("mail", "search_emails", "Look for messages in the mailbox."),
        ("maps", "get_directions", "Find a route between two places."),
        ("weather", "get_forecast", "Weather of the next days."),
    ]
    .into_iter()
    .map(|(server, name, about)| Tool::new(name).server(server).description(about))
    .collect()
}

fn names<'a>(hits: &[Hit<'a>]) -> Vec<&'a str> {
    hits.iter().map(|hit| hit.name).collect()
}

#[test]
fn each_search_gets_its_tool() {
    let index = office();
    let searches = [
        "weather forecast, temperature",
        "create calendar event, schedule meeting",
        "send email, write message",
    ];
    let mut found = names(&index.search_all(&searches, 3));
    found.sort_unstable();
    assert_eq!(found, ["create_event", "get_forecast", "send_email"]);
}

#[test]
fn the_lines_of_a_search_are_searches() {
    let index = office();
    let listed = index.search_all(&["weather forecast", "send email", "route"], 6);
    for text in [
        "weather forecast\nsend email\nroute",
        "\n  weather forecast\r\n\r\nsend email  \nroute\nroute\n",
        "1. weather forecast\n2. send email\n3) route",
        " 10. weather forecast\n  11. send email\n\t12)  route",
    ] {
        assert_eq!(index.search_all(&[text], 6), listed, "{text}");
    }
    let mixed = index.search_all(&["weather forecast\nsend email", "", "route"], 6);
    assert_eq!(mixed, listed);
}

#[test]
fn a_number_that_begins_no_list_stays() {
    let mut index = Index::new();
    index.add(Tool::new("convert").description("Convert 3.5 inch and 2 cups."));
    for search in ["3.5 inch", "2 cups"] {
        assert_eq!(names(&index.search_all(&[search], 1)), ["convert"]);
    }
    let one = index.search_all(&["70. cups"], 1)[0];
    assert_eq!(one, index.search_all(&["cups"], 1)[0]);
    assert!(index.search_all(&["70) convert"], 1)[0].exact);
}

#[test]
fn one_search_gives_the_order_of_a_plain_one() {
    let index = office();
    for request in [
        "send a message about the event",
        "events",
        "find",
        "nothing fits",
    ] {
        let plain = index.search(request, 6);
        let shares = index.search_all(&[request], 6);
        assert_eq!(names(&plain), names(&shares));
        for (plain_hit, share) in plain.iter().zip(&shares) {
            assert_eq!(share.score, plain_hit.score / plain[0].score);
        }
    }
}

#[test]
fn other_words_for_one_tool_do_no_harm() {
    let index = office();
    let searches = [
        "schedule meeting",
        "add event",
        "calendar event",
        "new appointment",
    ];
    assert_eq!(names(&index.search_all(&searches, 6))[0], "create_event");
}

#[test]
fn a_tool_that_fits_several_searches_moves_up() {
    let index: Index = [
        Tool::new("alpha").description("red green"),
        Tool::new("beta").description("red yellow"),
        Tool::new("gamma").description("green yellow"),
        Tool::new("delta").description("blue"),
    ]
    .into_iter()
    .collect();
    let hits = index.search_all(&["red", "green"], 4);
    assert_eq!(hits[0].name, "alpha");
    assert_eq!(hits[0].score, 1.0);
    assert_eq!(names(&hits), ["alpha", "beta", "gamma"]);
    assert_eq!(hits[1].score, hits[2].score);
}

#[test]
fn a_tool_with_all_the_words_pushes_no_other_back() {
    let mut index = office();
    let searches = [
        "how warm will it be, days",
        "how to go from home to work, places",
        "look for messages",
    ];
    let needed = ["get_directions", "get_forecast", "search_emails"];
    let sorted = |hits: &[Hit<'_>]| {
        let mut names: Vec<String> = hits.iter().map(|hit| hit.name.into()).collect();
        names.sort_unstable();
        names
    };
    assert_eq!(sorted(&index.search_all(&searches, 3)), needed);

    index.add(Tool::new("do_it_all").description(searches.join(" ")));
    let hits = index.search_all(&searches, 4);
    assert_eq!((hits[0].name, hits[0].score), ("do_it_all", 1.0));
    assert_eq!(sorted(&hits[1..]), needed);
}

#[test]
fn an_exact_name_comes_first() {
    let index = office();
    let hits = index.search_all(
        &["weather forecast of the next days", "mail__send_email"],
        6,
    );
    assert_eq!((hits[0].name, hits[0].exact), ("send_email", true));
    assert!(!hits[1].exact);
}

#[test]
fn limits_and_filters_apply() {
    let index = office();
    let searches = ["send email", "calendar event"];
    assert!(index.search_all(&searches, 0).is_empty());
    assert_eq!(index.search_all(&searches, 1).len(), 1);
    assert!(index.search_all(&searches, usize::MAX).len() < 7);
    let hits = index.search_all_where(&searches, 5, |hit| hit.server != "calendar");
    assert_eq!(names(&hits), ["send_email", "search_emails"]);

    assert!(index.search_all::<&str>(&[], 5).is_empty());
    assert!(index.search_all(&["", " \n "], 5).is_empty());
    assert!(Index::new().search_all(&searches, 5).is_empty());
}

#[test]
fn a_list_without_end_is_read_in_part() {
    let index = office();
    let many: Vec<String> = (0..19).map(|n| format!("nothing{n}")).collect();
    let with = |last: &[&str]| {
        let all = many.iter().map(String::as_str).chain(last.iter().copied());
        index.search_all(&all.collect::<Vec<_>>(), 5).len()
    };
    assert_eq!(with(&["send email"]), 2);
    assert_eq!(with(&[" \n", "nothing0", "send email"]), 2);
    assert_eq!(with(&["nothing at all", "send email"]), 0);
}

#[test]
fn a_smaller_limit_only_cuts_the_list() {
    let index = office();
    for searches in [
        ["event", "message in the mailbox", "places"],
        ["send a message about the events", "find a route", "day"],
        [
            "show the calendar",
            "look for people",
            "weather between two places",
        ],
    ] {
        let all = index.search_all(&searches, 6);
        for limit in 1..all.len() {
            assert_eq!(
                index.search_all(&searches, limit),
                all[..limit],
                "{searches:?}"
            );
        }
    }
}

#[test]
fn a_tool_that_fits_all_searches_a_little_is_found() {
    let colors = ["red", "green", "blue"];
    let mut index = Index::new();
    for (n, color) in (0..180).zip(colors.into_iter().cycle()) {
        index.add(Tool::new(format!("t{n}")).description(color));
    }
    index.add(Tool::new("paint").description("Red, green or blue, or whatever it was before."));
    // Each color has more tools that fit it better than one search looks at.
    assert!(index
        .search("red", 45)
        .iter()
        .all(|hit| hit.name != "paint"));
    let hits = index.search_all(&colors, 5);
    assert_eq!((hits[0].name, hits[0].score), ("paint", 2.0 / 3.0));
}

#[test]
fn what_was_learned_counts_too() {
    let mut index = office();
    index.learn("book a table", "calendar", "create_event");
    let hits = index.search_all(&["book a table for two", "send email"], 2);
    let mut found = names(&hits);
    found.sort_unstable();
    assert_eq!(found, ["create_event", "send_email"]);
}

#[test]
fn the_order_of_the_searches_changes_nothing() {
    let index = office();
    let mut searches = vec!["send email", "find route", "events of a day", "weather"];
    let hits = index.search_all(&searches, 6);
    for _ in 0..4 {
        searches.rotate_left(1);
        let turned = index.search_all(&searches, 6);
        assert_eq!(names(&turned), names(&hits), "{searches:?}");
    }
}

#[test]
fn the_text_for_the_model_is_short_and_has_an_example() {
    assert!(HOW_TO_SEARCH.contains("each on its own line: what"));
    assert!(HOW_TO_SEARCH.contains("`create calendar event, schedule meeting, add appointment`"));
    assert!(HOW_TO_SEARCH.split_whitespace().count() < 60);
}
