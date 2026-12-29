use toolcue::{Field, Index, Tool, Weights};

fn tool(server: &str, name: &str, description: &str) -> Tool {
    Tool::new(name).server(server).description(description)
}

fn office() -> Index {
    [
        tool("calendar", "create_event", "Add an event to the calendar."),
        tool("calendar", "list_events", "Show the events of a day."),
        tool(
            "github",
            "createPullRequest",
            "Open a pull request on a repository.",
        ),
        tool("github", "list-issues", "List the issues of a repository.")
            .param("state", "Which issues to return")
            .values(["open", "closed"]),
        tool(
            "mail",
            "send_email",
            "Send a message to one or more people.",
        ),
        tool("maps", "get_directions", "Find a route between two places.")
            .param("departure_time", "When the trip starts"),
    ]
    .into_iter()
    .collect()
}

fn names<'a>(index: &'a Index, request: &str, limit: usize) -> Vec<&'a str> {
    index
        .search(request, limit)
        .iter()
        .map(|h| h.name)
        .collect()
}

#[test]
fn words_inside_names_are_found() {
    let index = office();
    assert_eq!(names(&index, "pull request", 1), ["createPullRequest"]);
    assert_eq!(names(&index, "issues", 1), ["list-issues"]);
    assert_eq!(names(&index, "email", 1), ["send_email"]);
}

#[test]
fn a_tool_is_found_when_only_its_name_says_what_it_does() {
    let index: Index = [
        tool("zed-echo", "echo", "Returns the input."),
        tool("other", "ping", "Returns the input quickly."),
    ]
    .into_iter()
    .collect();
    assert_eq!(names(&index, "echo", 5), ["echo"]);
}

#[test]
fn every_way_to_write_a_name_is_exact() {
    let index = office();
    for request in [
        "create_event",
        "createEvent",
        "create-event",
        "Create Event",
        "mcp__calendar__create_event",
        "calendar__create_event",
        "calendar.create_event",
        "calendar/create_event",
        "use the `create_event` tool, please",
        "call calendar.create_event(title)",
    ] {
        let hits = index.search(request, 3);
        assert_eq!(hits[0].name, "create_event", "{request}");
        assert!(hits[0].exact, "{request}");
    }
}

#[test]
fn an_exact_name_beats_a_better_description() {
    let index: Index = [
        tool("graph", "search_graph", "Runs."),
        tool(
            "a",
            "find_nodes",
            "Search graph data: search a graph, graph search.",
        ),
        tool(
            "b",
            "graph_search_engine",
            "Search the graph with search graph queries.",
        ),
    ]
    .into_iter()
    .collect();
    let hits = index.search("search_graph", 3);
    assert_eq!(hits[0].name, "search_graph");
    assert!(hits[0].exact && !hits[1].exact);
}

#[test]
fn several_exact_names_come_first() {
    let index = office();
    let hits = index.search("load send_email and list_events", 2);
    let mut found: Vec<_> = hits.iter().map(|h| h.name).collect();
    found.sort_unstable();
    assert_eq!(found, ["list_events", "send_email"]);
    assert!(hits.iter().all(|h| h.exact));
}

#[test]
fn one_word_names_are_exact_only_alone() {
    let index: Index = [
        tool("web", "search", "Search the web."),
        tool("air", "search_flights", "Search for flights."),
    ]
    .into_iter()
    .collect();
    assert!(index.search("search", 1)[0].exact);
    assert_eq!(
        index.search("search for flights", 1)[0].name,
        "search_flights"
    );
}

#[test]
fn servers_tell_equal_names_apart() {
    let index: Index = [
        tool("jira", "search", "Search tickets."),
        tool("slack", "search", "Search messages."),
    ]
    .into_iter()
    .collect();
    assert_eq!(index.len(), 2);
    assert_eq!(index.search("mcp__slack__search", 1)[0].server, "slack");
    assert_eq!(index.search("jira search", 1)[0].server, "jira");
    assert_eq!(index.search("search", 5).len(), 2);
}

#[test]
fn a_request_with_two_steps_gets_a_tool_for_each() {
    let index: Index = [
        tool("w", "get_weather", "Get the weather of a city."),
        tool(
            "w",
            "get_weather_forecast",
            "Get the weather of a city for some days.",
        ),
        tool(
            "w",
            "get_weather_alerts",
            "Get the weather alerts of a city.",
        ),
        tool(
            "w",
            "get_weather_history",
            "Get the past weather of a city.",
        ),
        tool("m", "send_message", "Send a text."),
    ]
    .into_iter()
    .collect();
    let found = names(&index, "get the weather of the city and send it", 2);
    assert!(found.contains(&"send_message"), "{found:?}");
}

#[test]
fn parameters_and_their_values_are_searchable() {
    let index = office();
    assert_eq!(names(&index, "closed", 1), ["list-issues"]);
    assert_eq!(names(&index, "departure", 1), ["get_directions"]);
}

#[test]
fn an_unknown_word_reaches_its_longer_or_shorter_form() {
    let index: Index = [
        tool("", "list_repositories", "List them."),
        tool("", "read_config", "Read it."),
    ]
    .into_iter()
    .collect();
    assert_eq!(names(&index, "repo", 1), ["list_repositories"]);
    assert_eq!(names(&index, "configuration", 1), ["read_config"]);
    let once = index.search("repo", 1)[0].score;
    let twice = index.search("repo or repo", 1)[0].score;
    assert_eq!(once, twice);
}

#[test]
fn very_short_words_and_numbers_do_not_stretch() {
    let index: Index = [
        tool("", "abacus", "Counts."),
        tool("", "report_2026", "Sums up."),
        tool("", "cart", "Holds goods."),
    ]
    .into_iter()
    .collect();
    assert!(index.search("ab", 5).is_empty());
    assert_eq!(names(&index, "aba", 5), ["abacus"]);
    assert!(index.search("202", 5).is_empty());
    assert_eq!(names(&index, "cartography", 5), ["cart"]);
    assert!(index.search("abandon", 5).is_empty());
}

#[test]
fn only_the_closest_form_of_an_unknown_word_counts() {
    let index: Index = [
        Tool::new("both").description("report reposition"),
        Tool::new("neither").description("weather"),
    ]
    .into_iter()
    .collect();
    let reasons = index.explain("repo", "", "both");
    assert_eq!(reasons.len(), 1);
    assert_eq!(reasons[0].word, "report");
    assert!((index.search("repo", 1)[0].score - reasons[0].score).abs() < 1e-6);
}

#[test]
fn a_part_without_weight_never_matches() {
    let mut weights = Weights::default();
    weights.description = 0.0;
    let mut index = Index::with_weights(weights);
    index.add(tool("", "forecast", "Shows the weather."));
    assert!(index.search("weather", 5).is_empty());
    assert_eq!(names(&index, "forecast", 5), ["forecast"]);
}

#[test]
fn covered_words_count_less_the_next_time() {
    let mut index: Index = (0..6)
        .map(|i| tool("", &format!("filler_{i}"), "Unrelated."))
        .collect();
    index.extend([
        tool("", "weather_city", "Weather."),
        tool("", "weather_town", "Weather."),
        tool("", "weather_place", "Weather."),
        tool("", "music", "Starts, stops, or repeats a song."),
        tool("", "other_music", "Sells instruments, notes, and lessons."),
        tool("", "old_music", "Sells records."),
    ]);
    let request = "weather music";
    let alone = |name| -> f32 {
        let reasons = index.explain(request, "", name);
        reasons.iter().map(|reason| reason.score).sum()
    };
    let (first, second) = (alone("weather_city"), alone("music"));
    assert!(second < first && second > 0.7 * first, "{first} {second}");
    let hits = index.search(request, 3);
    let found: Vec<_> = hits.iter().map(|hit| hit.name).collect();
    assert_eq!(found, ["weather_city", "music", "weather_place"]);
    assert_eq!([hits[0].score, hits[1].score], [first, second]);
    assert!((hits[2].score - 0.7 * first).abs() < 1e-4);
}

#[test]
fn debug_shows_the_size_and_not_the_content() {
    let text = format!("{:?}", office());
    assert!(text.starts_with("Index { tools: 6, words: "), "{text}");
    assert!(!text.contains("create"));
}

#[test]
fn other_languages_work() {
    let index: Index = [
        tool("", "hava_durumu", "Şehir için hava durumunu gösterir."),
        tool("", "etkinlik_ekle", "Takvime yeni bir etkinlik ekler."),
        tool("", "weather_ar", "يعرض حالة الطقس في المدينة"),
        tool("", "weather_zh", "查询城市天气预报"),
    ]
    .into_iter()
    .collect();
    assert_eq!(names(&index, "SEHIR hava", 1), ["hava_durumu"]);
    assert_eq!(names(&index, "الطَّقس", 1), ["weather_ar"]);
    assert_eq!(names(&index, "天气", 1), ["weather_zh"]);
}

#[test]
fn a_word_with_marks_is_no_english_stop_word() {
    let index: Index = [
        tool("", "find_job", "İş ilanlarını arar"),
        tool("", "lock_card", "Khóa thẻ ngân hàng"),
        tool("", "order_tea", "Commande du thé à la menthe"),
        tool("", "send_message", "إرسال رسالة إلى شخص"),
    ]
    .into_iter()
    .collect();
    assert_eq!(names(&index, "iş", 5), ["find_job"]);
    for request in ["thẻ", "the\u{309}"] {
        assert_eq!(
            names(&index, request, 5),
            ["lock_card", "order_tea"],
            "{request}"
        );
    }
    // These still say nothing: English words, a single letter, and the Arabic word for "to".
    for request in ["what is the weather", "à", "إلى"] {
        assert!(index.search(request, 5).is_empty(), "{request}");
    }
}

#[test]
fn arabic_requests_meet_arabic_descriptions() {
    let index: Index = [
        tool("", "get_weather", "الحصول على حالة الطقس في مدينة"),
        tool("", "convert_currency", "تحويل العملات بسعر الصرف"),
        tool("", "set_reminder", "تعيين تذكير"),
        tool("", "search_hotels", "البحث عن الفنادق في مدينة"),
        tool("", "send_message", "إرسال رسالة"),
    ]
    .into_iter()
    .collect();
    for (request, name) in [
        ("كيف طقس القاهرة اليوم؟", "get_weather"),
        ("حول لي ٢٠٠ دولار", "convert_currency"),
        ("ذكرني بموعد الطبيب", "set_reminder"),
        ("أريد فندقًا في دبي", "search_hotels"),
        ("أرسل رسائل إلى الفريق", "send_message"),
    ] {
        assert_eq!(names(&index, request, 1), [name], "{request}");
    }
    let reasons = index.explain("ذكرني", "", "set_reminder");
    assert_eq!(reasons.len(), 1);
    assert_eq!(reasons[0].word, "√ذكر");
    assert_eq!(reasons[0].field, Field::Description);
}

#[test]
fn nothing_in_common_gives_nothing() {
    let index = office();
    assert!(index.search("quantum chromodynamics", 5).is_empty());
    assert!(index.search("", 5).is_empty());
    assert!(index.search("  ?!  ", 5).is_empty());
    assert!(index.search("event", 0).is_empty());
    assert!(Index::new().search("event", 5).is_empty());
}

#[test]
fn stop_words_count_when_there_is_nothing_else() {
    let index: Index = [
        tool("", "who_am_i", "Shows the current user."),
        tool("", "list_users", "Shows all users."),
    ]
    .into_iter()
    .collect();
    assert_eq!(names(&index, "who am I", 1), ["who_am_i"]);
    assert_eq!(names(&index, "where am I", 5), ["who_am_i"]);
    assert_eq!(names(&index, "am_i", 5), ["who_am_i"]);
}

#[test]
fn scores_never_rise_after_the_exact_names() {
    let index = office();
    let hits = index.search("list the open issues and send an email about events", 10);
    assert!(hits.len() > 3);
    assert!(hits.windows(2).all(|h| h[0].score >= h[1].score));
}

#[test]
fn the_filter_runs_before_the_limit() {
    let index: Index = (0..100)
        .map(|i| tool(&format!("s{i}"), "read_file", "Read a file."))
        .collect();
    let hits = index.search_where("read file", 5, |h| h.server == "s77");
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].server, "s77");
    assert!(index.search_where("read_file", 5, |_| false).is_empty());
}

#[test]
fn a_word_of_a_hidden_tool_hides_no_other_tool() {
    let index: Index = [
        tool("git", "list_repositories", "Show all of them."),
        tool("admin", "repo_audit", "Check the repo of a user."),
    ]
    .into_iter()
    .collect();
    // "repo" is a word of the hidden tool only, so it stands for "repository" here.
    let mine = |request: &str| index.search_where(request, 5, |hit| hit.server == "git");
    assert_eq!(mine("repo").len(), 1);
    assert_eq!(mine("show the repo")[0].name, "list_repositories");
    assert_eq!(names(&index, "repo", 5), ["repo_audit"]);
}

#[test]
fn tools_can_be_replaced_and_removed() {
    let mut index = office();
    let count = index.len();
    assert!(!index.add(tool("mail", "send_email", "Schedule a newsletter.")));
    assert_eq!(index.len(), count);
    assert_eq!(names(&index, "newsletter", 1), ["send_email"]);
    assert!(names(&index, "people", 1).is_empty());

    assert!(index.remove("mail", "send_email"));
    assert!(!index.remove("mail", "send_email"));
    assert!(!index.contains("mail", "send_email"));
    assert!(names(&index, "newsletter", 1).is_empty());

    assert_eq!(index.remove_server("calendar"), 2);
    assert_eq!(index.remove_server("calendar"), 0);
    assert_eq!(index.len(), count - 3);
    assert!(index.search("create_event", 5).iter().all(|h| !h.exact));
}

#[test]
fn reasons_name_the_word_and_the_field() {
    let index = office();
    let reasons = index.explain("closed issues", "github", "list-issues");
    assert!(reasons
        .iter()
        .any(|r| r.word == "clos" && r.field == Field::ParamValue));
    assert!(reasons
        .iter()
        .any(|r| r.word == "issu" && r.field == Field::Name));
    assert!(reasons.windows(2).all(|r| r[0].score >= r[1].score));
    assert!(reasons.iter().all(|r| r.score > 0.0));
    assert_eq!(index.explain("email", "mail", "send_email").len(), 1);
    assert!(index
        .explain("closed issues", "github", "nothing")
        .is_empty());
    assert!(index
        .explain("closed issues", "nobody", "list-issues")
        .is_empty());
}

#[test]
fn weights_change_the_ranking() {
    let tools = [
        tool("", "report", "Print the invoice."),
        tool("", "invoice", "Print the report."),
    ];
    let mut names_only = Weights::default();
    names_only.description = 0.0;
    let mut index = Index::with_weights(names_only);
    index.extend(tools.clone());
    assert_eq!(names(&index, "print an invoice", 5), ["invoice"]);

    let mut text_only = Weights::default();
    text_only.name = 0.0;
    let mut index = Index::with_weights(text_only);
    index.extend(tools);
    assert_eq!(names(&index, "print an invoice", 1), ["report"]);
}

#[test]
fn impossible_weights_do_no_harm() {
    let mut weights = Weights::default();
    weights.name = f32::NAN;
    weights.description = -1.0;
    let mut index = Index::with_weights(weights);
    index.add(tool("", "send_email", "Send a message."));
    assert!(index.search("message", 5).is_empty());
    assert!(index.search("send_email", 5)[0].exact);
}

#[test]
fn a_long_result_keeps_every_match() {
    let index: Index = (0..400)
        .map(|i| tool("s", &format!("read_file_{i}"), "Read a file."))
        .collect();
    let hits = index.search("read file", 1000);
    assert_eq!(hits.len(), 400);
    let mut found: Vec<_> = hits.iter().map(|h| h.name).collect();
    found.sort_unstable();
    found.dedup();
    assert_eq!(found.len(), 400);
}

#[test]
fn the_best_tool_is_found_among_many_weak_ones() {
    let mut index: Index = (0..300)
        .map(|i| {
            tool(
                "s",
                &format!("tool_{i}"),
                "Works with an invoice, a report and more.",
            )
        })
        .collect();
    index.add(tool("z", "zz_pay_invoice", "Pay an invoice."));
    assert_eq!(names(&index, "pay the invoice", 1), ["zz_pay_invoice"]);
    assert_eq!(names(&index, "pay the invoice", 3)[0], "zz_pay_invoice");
}

#[test]
fn an_index_can_be_shared_between_threads() {
    fn check<T: Send + Sync + Clone + std::fmt::Debug>(_: &T) {}
    let index = office();
    check(&index);
    std::thread::scope(|s| {
        for _ in 0..4 {
            s.spawn(|| assert_eq!(names(&index, "pull request", 1), ["createPullRequest"]));
        }
    });
}
