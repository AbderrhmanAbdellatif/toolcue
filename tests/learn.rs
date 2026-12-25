use toolcue::{Field, Index, Tool};

fn tool(server: &str, name: &str, description: &str) -> Tool {
    Tool::new(name).server(server).description(description)
}

fn office() -> Index {
    [
        tool("calendar", "create_event", "Add an event to the calendar."),
        tool("calendar", "list_events", "Show the events of a day."),
        tool("mail", "send_email", "Send a message to people."),
        tool("maps", "get_directions", "Find a route between two places."),
        tool("shop", "find_order", "Look up an order of a customer."),
    ]
    .into_iter()
    .collect()
}

fn names<'a>(index: &'a Index, request: &str, limit: usize) -> Vec<&'a str> {
    let hits = index.search(request, limit);
    hits.iter().map(|hit| hit.name).collect()
}

#[test]
fn a_request_teaches_the_next_one_like_it() {
    let mut index = office();
    assert!(names(&index, "book a table tonight", 5).is_empty());

    assert!(index.learn("book a table for Friday", "calendar", "create_event"));
    assert_eq!(names(&index, "book a table tonight", 5), ["create_event"]);
    assert_eq!(names(&index, "Tables, booked", 5), ["create_event"]);
    assert!(names(&index, "water the plants", 5).is_empty());
}

#[test]
fn a_request_in_another_language_finds_the_tool_after_the_first_time() {
    let mut index = office();
    index.learn("كيف اروح للمطار", "maps", "get_directions");
    index.learn(
        "yarınki toplantıyı takvime ekle",
        "calendar",
        "create_event",
    );
    assert_eq!(names(&index, "عايز اروح المطار", 1), ["get_directions"]);
    assert_eq!(
        names(&index, "takvime bir toplantı ekle", 1),
        ["create_event"]
    );
}

#[test]
fn the_same_request_brings_its_tool_first() {
    let mut index = office();
    let request = "show the message of the day";
    assert_eq!(names(&index, request, 1), ["list_events"]);
    index.learn(request, "mail", "send_email");
    index.learn(request, "mail", "send_email");
    assert_eq!(names(&index, request, 1), ["send_email"]);
}

#[test]
fn a_repeated_request_outweighs_a_slip() {
    let mut index = office();
    let request = "tell everybody";
    index.learn(request, "calendar", "create_event");
    assert_eq!(names(&index, request, 5), ["create_event"]);
    for _ in 0..3 {
        index.learn(request, "mail", "send_email");
    }
    assert_eq!(names(&index, request, 5), ["send_email", "create_event"]);
}

#[test]
fn repeating_a_request_does_not_change_what_a_similar_one_finds() {
    let mut index = office();
    index.learn("ping the whole team", "mail", "send_email");
    let once = index.search("ping the server", 1)[0].score;
    for _ in 0..100 {
        index.learn("ping the whole team", "mail", "send_email");
    }
    assert_eq!(index.search("ping the server", 1)[0].score, once);
}

#[test]
fn many_requests_for_a_tool_say_more_than_one() {
    let mut index = office();
    let score = |index: &Index| index.search("ping the server", 1)[0].score;
    index.learn("ping the team", "mail", "send_email");
    let one = score(&index);
    index.learn("ping my boss", "mail", "send_email");
    let two = score(&index);
    index.learn("ping Anna", "mail", "send_email");
    assert!(one < two && two < score(&index));
}

#[test]
fn one_common_word_in_a_long_request_says_nothing() {
    let mut index: Index = [tool("mail", "send_email", "")].into_iter().collect();
    index.learn("ping Anna", "mail", "send_email");
    index.learn("omelette", "mail", "send_email");
    let story = "harbour ferry bread football bicycle fence meadow lantern violin";
    assert_eq!(names(&index, "omelette ferry bread", 1), ["send_email"]);
    assert!(names(&index, &format!("omelette {story}"), 1).is_empty());

    let request = format!("omelette ping Anna {story}");
    let reasons = index.explain(&request, "mail", "send_email");
    let words: Vec<&str> = reasons.iter().map(|reason| reason.word.as_str()).collect();
    assert_eq!(words, ["anna", "ping"]);
}

#[test]
fn a_good_definition_needs_no_lessons() {
    let mut index = office();
    let request = "find a route between two places";
    let before = index.search(request, 1)[0].score;
    index.learn("a quiet route", "calendar", "create_event");
    let hits = index.search(request, 5);
    assert_eq!((hits[0].name, hits[0].score), ("get_directions", before));

    index.learn("a route through the woods", "maps", "get_directions");
    let after = index.search(request, 1)[0].score;
    assert!(after > before && after < 1.1 * before, "{before} {after}");
}

#[test]
fn the_definition_decides_between_tools_that_answered_the_same() {
    let mut index = office();
    for (server, name) in [("calendar", "create_event"), ("mail", "send_email")] {
        index.learn("tell people about lunch", server, name);
    }
    assert_eq!(
        names(&index, "tell people about lunch", 2),
        ["send_email", "create_event"]
    );
    assert_eq!(
        names(&index, "tell the calendar about lunch", 2),
        ["create_event", "send_email"]
    );
}

#[test]
fn a_tool_can_learn_before_it_is_added_and_after_it_is_removed() {
    let mut index = office();
    let request = "tweet the news";
    index.learn("tweet a picture", "social", "post");
    assert!(names(&index, request, 5).is_empty());

    index.add(tool("social", "post", "Publish something."));
    assert_eq!(names(&index, request, 5), ["post"]);
    index.add(tool("social", "post", "Publish anything."));
    assert_eq!(names(&index, request, 5), ["post"]);

    assert_eq!(index.remove_server("social"), 1);
    assert!(names(&index, request, 5).is_empty());
    index.learn("tweet my lunch", "social", "post");
    index.add(tool("other", "post", "Publish something."));
    assert!(names(&index, request, 5).is_empty());
    index.add(tool("social", "post", "Publish something."));
    assert_eq!(index.search(request, 5)[0].server, "social");
}

#[test]
fn a_request_without_a_word_of_its_own_teaches_nothing() {
    let mut index = office();
    for request in [
        "",
        "  ",
        "do it",
        "4711",
        "what is this?",
        "!!!",
        "2026-12-25",
    ] {
        assert!(!index.learn(request, "mail", "send_email"), "{request}");
        assert!(names(&index, request, 5).is_empty(), "{request}");
    }
}

#[test]
fn numbers_do_not_count() {
    let mut index = office();
    index.learn("parcel 4711 is late", "shop", "find_order");
    let score = |request: &str| index.search(request, 1)[0].score;
    assert_eq!(score("parcel 4711 is late"), score("parcel 9 is late"));
}

#[test]
fn a_tool_remembers_its_last_fifty_requests() {
    let mut index = office();
    let request = |n: usize| {
        let letter = |n: usize| char::from(b'a' + n as u8);
        format!("xy{}{}zz", letter(n / 26), letter(n % 26))
    };
    for n in 0..50 {
        index.learn(&request(n), "mail", "send_email");
    }
    assert!((0..50).all(|n| names(&index, &request(n), 1) == ["send_email"]));

    index.learn(&request(0), "mail", "send_email"); // Now the second one is the oldest.
    index.learn(&request(50), "mail", "send_email");
    assert!(names(&index, &request(1), 1).is_empty());
    for n in [0, 2, 49, 50] {
        assert_eq!(names(&index, &request(n), 1), ["send_email"], "{n}");
    }
    for n in 51..600 {
        index.learn(&request(n), "mail", "send_email");
    }
    for n in 0..600 {
        let expected: &[&str] = if n < 550 { &[] } else { &["send_email"] };
        assert_eq!(names(&index, &request(n), 1), expected, "{n}");
    }
}

#[test]
fn servers_that_come_and_go_do_not_fill_the_memory() {
    let mut index = office();
    index.learn("first of all, a haircut", "calendar", "create_event");
    index.learn("a dentist, too", "calendar", "create_event");
    let mut session = 0;
    let mut sing = |index: &mut Index, times: usize| {
        for _ in 0..times {
            index.learn("sing a song", &format!("session-{session}"), "run");
            session += 1;
        }
    };
    sing(&mut index, 19_998);
    assert_eq!(names(&index, "haircut", 1), ["create_event"]);
    assert_eq!(names(&index, "dentist", 1), ["create_event"]);
    sing(&mut index, 1);
    assert!(names(&index, "haircut", 1).is_empty());
    assert_eq!(names(&index, "dentist", 1), ["create_event"]);
    sing(&mut index, 50);
    assert!(names(&index, "dentist", 1).is_empty());

    // The first 49 songs are forgotten too.
    index.add(tool("session-48", "run", ""));
    index.add(tool("session-49", "run", ""));
    let hits = index.search("sing for me", 5);
    let servers: Vec<&str> = hits.iter().map(|hit| hit.server).collect();
    assert_eq!(servers, ["session-49"]);
}

#[test]
fn both_parts_of_a_request_get_a_tool() {
    let mut index = office();
    for request in ["ping Anna", "ping the team", "ping my boss about lunch"] {
        index.learn(request, "mail", "send_email");
        index.learn(request, "mail", "send_sms");
        index.learn(request, "chat", "write");
    }
    index.learn("reserve a room", "calendar", "create_event");
    index.add(tool("mail", "send_sms", "Send a text to a phone."));
    index.add(tool("chat", "write", "Write to a channel."));
    let found = names(&index, "reserve a room and ping the visitors", 2);
    assert_eq!(found.len(), 2);
    assert!(found.contains(&"create_event"), "{found:?}");
}

#[test]
fn a_filter_applies_to_what_was_learned() {
    let mut index = office();
    index.learn("book a table", "calendar", "create_event");
    index.learn("book a table", "mail", "send_email");
    let hits = index.search_where("book a table", 5, |hit| hit.server != "mail");
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].name, "create_event");
}

#[test]
fn the_reasons_name_the_earlier_requests() {
    let mut index = office();
    index.learn("book a table for my parents", "calendar", "create_event");
    let request = "book an event for my parents";
    let reasons = index.explain(request, "calendar", "create_event");
    let from = |field: Field| -> Vec<&str> {
        let reasons = reasons.iter().filter(|reason| reason.field == field);
        reasons.map(|reason| reason.word.as_str()).collect()
    };
    assert_eq!(from(Field::Name), ["event"]);
    assert_eq!(from(Field::Request), ["book", "parent"]);
    let sum: f32 = reasons.iter().map(|reason| reason.score).sum();
    let score = index.search(request, 1)[0].score;
    assert!((sum - score).abs() < 1e-4 * score, "{sum} {score}");
    assert!(index.explain(request, "maps", "get_directions").is_empty());
}

#[test]
fn a_whole_document_as_a_request_is_no_burden() {
    let mut index = office();
    let words =
        |n: u32| (0..n).map(|n| format!("w{} ", char::from_u32(0x4E00 + n % 20_000).unwrap()));
    let long: String = words(100_000).collect();
    let started = std::time::Instant::now();
    for _ in 0..3 {
        index.learn(&long, "mail", "send_email");
        assert_eq!(names(&index, &long, 1), ["send_email"]);
    }
    assert!(started.elapsed().as_secs() < 5);
}
