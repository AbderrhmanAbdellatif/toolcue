use toolcue::{Hit, Index, Tool};

/// Reads a tool such as `send_message(channel_id, text?)`. A parameter with a question
/// mark is optional.
fn tool(text: &str) -> Tool {
    let (name, params) = text.split_once('(').unwrap_or((text, ""));
    params
        .trim_end_matches(')')
        .split(", ")
        .filter(|param| !param.is_empty())
        .fold(Tool::new(name).server("app"), |tool, param| {
            match param.strip_suffix('?') {
                Some(optional) => tool.param(optional, ""),
                None => tool.param(param, "").required(),
            }
        })
}

fn index(tools: &[&str]) -> Index {
    tools.iter().map(|text| tool(text)).collect()
}

/// The suppliers for these tools, each as `parameter: supplier`.
fn supplied(index: &Index, names: &[&str]) -> Vec<String> {
    let hits: Vec<Hit> = names.iter().map(|name| Hit::named("app", name)).collect();
    index
        .suppliers(&hits, 9)
        .iter()
        .map(|s| format!("{}: {}", s.param, s.name))
        .collect()
}

/// Checks what the first tool gets from the others.
fn check(tools: &[&str], expected: &[&str]) {
    let index = index(tools);
    let (name, _) = tools[0].split_once('(').unwrap_or((tools[0], ""));
    assert_eq!(supplied(&index, &[name]), expected, "{tools:?}");
}

#[test]
fn ids_come_from_the_tool_that_lists_the_thing() {
    for (asks, gives) in [
        ("send_message(channel_id)", "list_channels"),
        ("sendMessage(channelId)", "listChannels"),
        ("send-message(channel-uuid)", "get-channels"),
        ("post(channel_ids)", "find_channel(name)"),
        ("archive(id_channel)", "get_all_channel"),
        ("read_query(database_id)", "list_databases"),
        ("query(db_id)", "list_databases"),
        ("get_repository_tree(repositoryId)", "search_repos(q)"),
        ("run_job(job_sha)", "enumerate_jobs"),
        ("delete_company(company_id)", "fetch_companies"),
        ("get_person_details(person_id)", "search_people(query)"),
        ("add_to_queue(track_uri)", "search_tracks(query)"),
        ("assign(staff_id)", "list_staff"),
        ("kick(guild_id, user)", "list_servers"),
        ("invite(user_id)", "list_members"),
        ("assign(assignee_id)", "search_users(query)"),
    ] {
        let param = asks.split(['(', ')', ',']).nth(1).unwrap();
        let name = gives.split('(').next().unwrap();
        check(&[asks, gives], &[&format!("{param}: {name}")]);
    }
}

#[test]
fn a_bare_id_is_that_of_the_thing_in_the_name() {
    check(
        &["update_order(id)", "list_orders", "list_users"],
        &["id: list_orders"],
    );
    check(
        &["get_channel_members(id)", "list_channels", "list_members"],
        &["id: list_channels"],
    );
    check(
        &["queue_track(uri)", "search_tracks(query)"],
        &["uri: search_tracks"],
    );
    check(&["open(id)", "search(query)"], &["id: search"]);
    let index: Index = [
        Tool::new("update_page_comment")
            .param("id", "The page")
            .required(),
        Tool::new("list_comments"),
        Tool::new("list_pages"),
    ]
    .into_iter()
    .collect();
    let suppliers = index.suppliers(&[Hit::named("", "update_page_comment")], 9);
    assert_eq!(suppliers.len(), 1);
    assert_eq!(suppliers[0].name, "list_pages");
}

#[test]
fn a_thing_can_have_several_words() {
    check(
        &[
            "review(pull_request)",
            "list_pull_requests",
            "list_requests",
        ],
        &["pull_request: list_pull_requests"],
    );
    check(
        &["create_issue(issue_type)", "get_project_issue_types"],
        &["issue_type: get_project_issue_types"],
    );
    check(
        &["export(account_summary)", "get_account_summary(year)"],
        &["account_summary: get_account_summary"],
    );
    check(&["merge(pull_number)", "list_pull_requests"], &[]);
    check(
        &["compare(base_branch)", "list_branches"],
        &["base_branch: list_branches"],
    );
    check(
        &[
            "restore(file_version_id)",
            "list_files",
            "list_file_versions",
        ],
        &["file_version_id: list_file_versions"],
    );
    check(
        &["restore_file(version_id)", "list_files", "list_versions"],
        &["version_id: list_versions"],
    );
    check(
        &["solve_problem(title_slug)", "list_problems"],
        &["title_slug: list_problems"],
    );
    check(
        &[
            "update_issue_field(issue_id)",
            "list_issue_fields",
            "list_issues",
        ],
        &["issue_id: list_issues"],
    );
}

#[test]
fn names_and_numbers_come_from_lists_only() {
    check(
        &["merge_pull_request(pull_number)", "list_pull_requests"],
        &["pull_number: list_pull_requests"],
    );
    check(
        &["close(issue_number)", "list_issues"],
        &["issue_number: list_issues"],
    );
    check(
        &["checkout(branch)", "list_branches"],
        &["branch: list_branches"],
    );
    check(
        &["describe_table(table_name)", "list_tables"],
        &["table_name: list_tables"],
    );
    for gives in ["list_staff", "get_all_staff", "staff(action)"] {
        let name = gives.split('(').next().unwrap();
        check(&["assign(staff)", gives], &[&format!("staff: {name}")]);
    }
    check(&["merge(base)", "list_bases"], &["base: list_bases"]);
    check(&["unlock(key)", "list_keys"], &["key: list_keys"]);
    check(&["checkout(branch)", "get_branch(name)"], &[]);
    check(&["checkout(branch?)", "list_branches"], &[]);
}

#[test]
fn what_a_person_says_needs_no_tool() {
    check(
        &[
            "send(text, limit, start_date, file_name, new_title, title)",
            "list_texts",
            "list_limits",
            "list_dates",
            "list_files",
            "list_titles",
        ],
        &["file_name: list_files"],
    );
}

#[test]
fn new_and_common_names_need_no_tool() {
    check(&["print(id_card_photo)", "list_photos"], &[]);
    check(&["rename(new_branch)", "list_branches"], &[]);
    check(&["clone(repo)", "list_repos"], &[]);
    check(
        &["clone(repository)", "list_repos"],
        &["repository: list_repos"],
    );
    check(&["add_label(label)", "list_labels"], &[]);
    check(
        &["add_label(label_id)", "list_labels"],
        &["label_id: list_labels"],
    );
}

#[test]
fn a_choice_between_fixed_values_needs_no_tool() {
    let tools = |tool: Tool| -> Index { [tool, Tool::new("list_regions")].into_iter().collect() };
    let deploy = Tool::new("deploy").param("region", "").required();
    let hit = [Hit::named("", "deploy")];
    assert_eq!(tools(deploy.clone()).suppliers(&hit, 9).len(), 1);
    assert_eq!(tools(deploy.values(["eu", "us"])).suppliers(&hit, 9), []);
}

#[test]
fn tools_that_change_something_supply_nothing() {
    check(
        &[
            "send_message(channel_id)",
            "create_channel(name)",
            "delete_channels",
            "find_or_create_channel(name)",
            "archive_channels",
        ],
        &[],
    );
}

#[test]
fn the_tool_that_makes_a_thing_does_not_ask_for_it() {
    check(&["create_issue(issue_id)", "list_issues"], &[]);
    check(&["create_branch(branch)", "list_branches"], &[]);
    check(
        &["create_issue(project_id)", "list_projects"],
        &["project_id: list_projects"],
    );
}

#[test]
fn lists_go_before_results_and_single_things() {
    let get = "get_customer(email)";
    let search = "search(query)";
    let asks = "refund(customer_id)";
    let order = tool("get_order(number)").returns("order.customer_id");
    let with = |more: &[&str]| -> Index {
        let tools = more.iter().map(|text| tool(text));
        tools.chain([tool(asks), order.clone()]).collect()
    };
    assert_eq!(
        supplied(&with(&["list_customers", get, search]), &["refund"]),
        ["customer_id: list_customers"]
    );
    assert_eq!(
        supplied(&with(&[get, search]), &["refund"]),
        ["customer_id: get_order"]
    );
    check(&[asks, get, search], &["customer_id: get_customer"]);
    check(&[asks, search], &["customer_id: search"]);
    check(&[asks, "delete_customer(name)"], &[]);
    check(&[asks, "get_customer_address(city)"], &[]);
}

#[test]
fn the_closest_tool_is_taken() {
    let asks = "close_ticket(comment_id)";
    for (best, other) in [
        ("list_ticket_comments", "list_page_comments"),
        ("list_comments", "find_page_comments"),
        ("list_ticket_comments", "list_comments"),
        ("find_comments_by_year", "list_comments"),
        ("search_comments(query)", "list_comments(year)"),
        ("list_comments", "get_recent_comments"),
        ("get_comments", "get_comment(url)"),
        ("get_a_comments", "get_b_comments"),
    ] {
        let name = best.split('(').next().unwrap();
        let expected = format!("comment_id: {name}");
        check(&[asks, best, other], &[&expected]);
        check(&[asks, other, best], &[&expected]);
    }
    let sales = [("list_sales", ""), ("get_sale(code)", "")];
    let sales = sales.map(|(name, _)| tool(name).returns("customer_id"));
    let index: Index = [tool("refund(customer_id)")]
        .into_iter()
        .chain(sales)
        .collect();
    assert_eq!(supplied(&index, &["refund"]), ["customer_id: list_sales"]);
}

#[test]
fn the_comments_of_another_thing_are_not_taken() {
    let list = "list_page_comments(page_id)";
    for (asks, gives) in [
        ("edit_ticket_comment", false),
        ("edit_post_comment", false),
        ("edit_page_comment", true),
        ("edit_comment", true),
        ("pin_comment", true),
        ("add_or_edit_comment", true),
        ("edit_the_comment", true),
        ("reply_in_comment", true),
    ] {
        let index = index(&[&format!("{asks}(comment_id)"), list]);
        assert_eq!(supplied(&index, &[asks]).len() == 1, gives, "{asks}");
    }
    check(
        &[
            "edit_ticket_comment(comment_id)",
            "list_page_comments(text)",
        ],
        &["comment_id: list_page_comments"],
    );
    check(
        &["app_post_comment(post_id)", "app_list_page_posts(page_id)"],
        &["post_id: app_list_page_posts"],
    );
}

#[test]
fn verbs_can_be_nouns() {
    check(
        &["edit(post_id)", "post_search(query)"],
        &["post_id: post_search"],
    );
    check(
        &["edit(post_id)", "post-find-posts(query)"],
        &["post_id: post-find-posts"],
    );
    check(&["cancel(run_id)", "list_runs"], &["run_id: list_runs"]);
    check(&["edit(flight_id)", "book_flights"], &[]);
    check(&["edit(book_id)", "book_details"], &[]);
    check(
        &["edit(movie_id)", "get-search-movie(query)", "get-movies"],
        &["movie_id: get-search-movie"],
    );
    check(
        &["rate(movie_name)", "get-search-movie(query)"],
        &["movie_name: get-search-movie"],
    );
}

#[test]
fn a_name_without_a_verb_is_known_by_its_description() {
    for (about, gives) in [
        ("Lists the projects.", true),
        ("Returns your project", true),
        ("- Search projects", true),
        ("Creates a project.", false),
        ("All projects, listed", false),
        ("", false),
    ] {
        let projects = Tool::new("your_project").server("app").description(about);
        let index: Index = [tool("close(project_id)"), projects].into_iter().collect();
        assert_eq!(supplied(&index, &["close"]).len() == 1, gives, "{about}");
    }
    let methods = tool("project(method)").description("Creates or lists projects.");
    let index: Index = [tool("close(project_id)"), methods].into_iter().collect();
    assert_eq!(supplied(&index, &["close"]), ["project_id: project"]);
    let adds = tool("project_add").description("Lists the projects.");
    let index: Index = [tool("close(project_id)"), adds].into_iter().collect();
    assert_eq!(supplied(&index, &["close"]), [""; 0]);
}

#[test]
fn some_names_end_in_the_word_tool() {
    let index = index(&[
        "app_delete_file_tool(file_id)",
        "app_files_list_tool",
        "app_get_file_info_tool(file_id)",
        "app_close_ticket_tool(ticket_id)",
        "app_search_tool(query)",
        "app_run_tool(tool_id)",
        "app_list_tools",
        "app_get_info",
    ]);
    let found = |name: &str| supplied(&index, &[name]);
    assert_eq!(
        found("app_delete_file_tool"),
        ["file_id: app_files_list_tool"]
    );
    assert_eq!(
        found("app_close_ticket_tool"),
        ["ticket_id: app_search_tool"]
    );
    assert_eq!(found("app_run_tool"), ["tool_id: app_list_tools"]);
}

#[test]
fn a_name_can_be_made_of_endings() {
    check(&["share(summary_id)", "get_info", "get_data_tool"], &[]);
    check(
        &["share(summary_id)", "list_summaries"],
        &["summary_id: list_summaries"],
    );
}

#[test]
fn a_tool_with_an_action_can_list() {
    check(
        &["close(project_id)", "projects(action)"],
        &["project_id: projects"],
    );
    check(&["close(project_id)", "projects(name)"], &[]);
}

#[test]
fn what_follows_a_preposition_is_not_listed() {
    let list = "list_members_of_team";
    check(
        &["mute(member_id)", list],
        &["member_id: list_members_of_team"],
    );
    check(&["mute(team_id)", list], &[]);
    check(
        &["mute(team_id)", "list_members_and_teams"],
        &["team_id: list_members_and_teams"],
    );
}

#[test]
fn the_search_of_a_server_finds_what_it_speaks_of() {
    let search = Tool::new("wiki_search")
        .server("wiki")
        .description("Find spaces")
        .param("query", "")
        .required();
    let find = |param: &str, search: &Tool| {
        let asks = Tool::new("open").server("wiki").param(param, "").required();
        let index: Index = [asks, search.clone()].into_iter().collect();
        index.suppliers(&[Hit::named("wiki", "open")], 9).len()
    };
    assert_eq!(find("space_name", &search), 1);
    assert_eq!(find("folder_name", &search), 0);
    assert_eq!(find("folder_id", &search), 1);
    assert_eq!(find("space", &search), 0);
    let other = Tool::new("notes_search")
        .server("wiki")
        .description("Find spaces");
    assert_eq!(find("space_id", &other), 0);
}

#[test]
fn a_result_says_which_ids_it_holds() {
    for (field, holds) in [
        ("customer_id", true),
        ("orders[].customerId", true),
        ("customer.id", true),
        ("data.customers[].node.id", true),
        ("customers[]", true),
        ("customer", false),
        ("customer.name", false),
        ("id", false),
        ("customer.orders[].id", false),
    ] {
        let index: Index = [
            tool("refund(customer_id)"),
            tool("get_report").returns(field),
        ]
        .into_iter()
        .collect();
        assert_eq!(!supplied(&index, &["refund"]).is_empty(), holds, "{field}");
    }
}

#[test]
fn only_a_tool_that_reads_supplies_from_its_result() {
    for (name, gives) in [
        ("get_status", true),
        ("vm_status", false),
        ("provision_vm", false),
        ("create_vm", false),
    ] {
        let index: Index = [tool("stop(vm_id)"), tool(name).returns("vm_id")]
            .into_iter()
            .collect();
        assert_eq!(!supplied(&index, &["stop"]).is_empty(), gives, "{name}");
    }
}

#[test]
fn what_begins_a_thing_supplies_it() {
    check(
        &["get_query_results(execution_id)", "run_execution(sql)"],
        &["execution_id: run_execution"],
    );
    check(
        &["run_code(sandbox_id)", "create_sandbox"],
        &["sandbox_id: create_sandbox"],
    );
    check(
        &["list_mails(session_id)", "login(user, password)"],
        &["session_id: login"],
    );
    check(&["list_mails(session_id)", "get_weather(city)"], &[]);
    for begins in [
        "create_order(item)",
        "submit_order(item)",
        "open_order(item)",
    ] {
        check(&["get_order(order_id)", begins], &[]);
    }
}

#[test]
fn a_description_can_name_the_tool() {
    let index: Index = [
        tool("list_channels"),
        tool("lookup_place(text)"),
        tool("delete_place(text)"),
        tool("find(text)"),
        Tool::new("lookup_place").server("other"),
    ]
    .into_iter()
    .collect();
    let found = |about: &str| {
        let mut index = index.clone();
        index.add(tool("send(text)").param("channel_id", about).required());
        supplied(&index, &["send"])
    };
    for about in [
        "Call `lookup_place` first",
        "from lookupPlace.",
        "See _lookup-place_, or list_channels",
    ] {
        assert_eq!(found(about), ["channel_id: lookup_place"], "{about}");
    }
    for about in [
        "Not after delete_place, nor other_tool",
        "Lookup place",
        "Find it first",
        "_find_ it first",
        "send",
    ] {
        assert_eq!(found(about), ["channel_id: list_channels"], "{about}");
    }
}

#[test]
fn a_supplier_does_not_need_the_same_id() {
    check(
        &[
            "delete_page(page_id)",
            "get_page(page_id)",
            "list_page_comments(page_id)",
        ],
        &[],
    );
    check(
        &["delete_page(page_id)", "get_page(id)", "search(query)"],
        &["page_id: search"],
    );
    check(&["describe(table_name)", "get_tables(table_name)"], &[]);
    check(
        &["describe(table_name)", "get_tables(table_name?)"],
        &["table_name: get_tables"],
    );
}

#[test]
fn suppliers_of_suppliers_come_after_them() {
    let index = index(&[
        "send_message(channel_id)",
        "list_channels(team_id)",
        "list_teams(company_id)",
        "list_companies",
    ]);
    assert_eq!(
        supplied(&index, &["send_message"]),
        ["channel_id: list_channels", "team_id: list_teams"]
    );
    let hits = [Hit::named("app", "send_message")];
    let suppliers = index.suppliers(&hits, 9);
    assert_eq!(suppliers[0].needed_by, "send_message");
    assert_eq!(suppliers[1].needed_by, "list_channels");
    assert_eq!(suppliers[1].server, "app");
    assert_eq!(index.suppliers(&hits, 1), suppliers[..1]);
    assert_eq!(index.suppliers(&hits, 0), []);
}

#[test]
fn what_most_tools_need_comes_first() {
    let index = index(&[
        "tag_page(tag_id, page_id)",
        "move_page(page_id)",
        "merge(branch)",
        "list_branches",
        "list_tags",
        "find_pages(text)",
    ]);
    assert_eq!(
        supplied(&index, &["merge", "tag_page", "move_page"]),
        [
            "page_id: find_pages",
            "tag_id: list_tags",
            "branch: list_branches"
        ]
    );
    assert_eq!(
        supplied(&index, &["merge", "gone", "merge", "merge", "move_page"]),
        ["page_id: find_pages", "branch: list_branches"]
    );
}

#[test]
fn nothing_is_added_that_the_hits_supply() {
    let index = index(&["send(channel_id)", "list_channels", "search_channels(name)"]);
    assert_eq!(supplied(&index, &["send"]).len(), 1);
    assert_eq!(supplied(&index, &["send", "list_channels"]).len(), 0);
    assert_eq!(supplied(&index, &["send", "search_channels"]).len(), 0);
}

#[test]
fn suppliers_are_on_the_same_server_and_allowed() {
    let mut index = index(&["send(channel_id)", "list_channels", "search_channels(name)"]);
    let hits = [Hit::named("app", "send")];
    let best = index.suppliers(&hits, 1)[0].name;
    let other = index.suppliers_where(&hits, 1, |tool| tool.name != best);
    assert_eq!(other.len(), 1);
    assert_ne!(other[0].name, best);
    assert_eq!(index.suppliers_where(&hits, 1, |_| false), []);

    index.remove_server("app");
    index.add(tool("send(channel_id)"));
    index.add(Tool::new("list_channels").server("other"));
    index.add(Tool::new("list_channels"));
    assert_eq!(index.suppliers(&hits, 9), []);
}

#[test]
fn optional_ids_count_where_nothing_is_required() {
    check(
        &["update_event(event_id?, title?)", "search_events(query?)"],
        &["event_id: search_events"],
    );
    check(
        &["update_event(title, event_id?)", "search_events(query?)"],
        &[],
    );
    check(&["list_events(calendar_id?)", "list_calendars"], &[]);
    check(&["get_events(event_id?)", "search_events(query)"], &[]);
}

const WIKI_AND_JIRA: &[&str] = &[
    "jira_edit_comment(issue_id, comment_id)",
    "jira_list_comments(issue_id)",
    "jira_find_issues(text)",
    "wiki_list_comments(page_id)",
    "wiki_find_pages(text)",
    "wiki_tag_page(page_id, text)",
    "wiki_link_board(board_id, project_name)",
    "jira_list_boards",
    "jira_list_projects",
];

#[test]
fn a_shared_start_of_the_names_is_a_server_of_its_own() {
    let index = index(WIKI_AND_JIRA);
    assert_eq!(
        supplied(&index, &["jira_edit_comment"]),
        [
            "issue_id: jira_find_issues",
            "comment_id: jira_list_comments"
        ]
    );
    assert_eq!(
        supplied(&index, &["wiki_tag_page"]),
        ["page_id: wiki_find_pages"]
    );
    assert_eq!(
        supplied(&index, &["wiki_link_board"]),
        [
            "board_id: jira_list_boards",
            "project_name: jira_list_projects"
        ]
    );
}

#[test]
fn without_a_server_a_shared_start_keeps_ids_apart() {
    let tools = WIKI_AND_JIRA.iter().map(|text| tool(text).server(""));
    let index: Index = tools.collect();
    let names = |name: &str| -> Vec<&str> {
        let suppliers = index.suppliers(&[Hit::named("", name)], 9);
        suppliers.iter().map(|supplier| supplier.name).collect()
    };
    assert_eq!(names("wiki_tag_page"), ["wiki_find_pages"]);
    assert_eq!(names("wiki_link_board"), [""; 0]);

    let tools = [
        "messages_send(channel_id)",
        "messages_list",
        "channels_list",
        "channels_create(name)",
    ];
    let tools = tools.iter().map(|text| tool(text).server(""));
    let suppliers = tools.collect::<Index>();
    let suppliers = suppliers.suppliers(&[Hit::named("", "messages_send")], 9);
    assert_eq!(suppliers.len(), 1);
    assert_eq!(suppliers[0].name, "channels_list");
}

#[test]
fn a_start_that_one_tool_has_is_no_server() {
    let mut index: Index = ["chat_close_thread(comment_id)", "news_list_comments"]
        .iter()
        .map(|text| tool(text).server(""))
        .collect();
    let count = |index: &Index| {
        index
            .suppliers(&[Hit::named("", "chat_close_thread")], 9)
            .len()
    };
    for _ in 0..3 {
        assert_eq!(count(&index), 1);
        index.add(Tool::new("chat_open_thread"));
        index.add(Tool::new("news_list_pages"));
        assert_eq!(count(&index), 0);
        index.remove("", "chat_open_thread");
        index.remove("", "news_list_pages");
    }
    let index = self::index(&[
        "chat_close_thread(comment_id)",
        "chat_open_thread",
        "news_list_comments",
        "news_list_pages",
        "search_comments",
    ]);
    let suppliers = supplied(&index, &["chat_close_thread"]);
    assert_eq!(suppliers, ["comment_id: search_comments"]);
}

/// A tool that asks for so many ids of a user, each under another name.
fn asks_for_users(name: &str, ids: impl Iterator<Item = usize>) -> Tool {
    ids.fold(Tool::new(name).server("app"), |tool, at| {
        tool.param(
            format!("{}user_id{}", "_".repeat(at / 50), "_".repeat(at % 50)),
            "",
        )
    })
}

#[test]
fn a_hundred_parameters_are_read() {
    let of = |ids: Vec<usize>| -> Index {
        let list = tool("get_all").returns("channels[].id");
        let asks = asks_for_users("remove", ids.into_iter()).param("zz_channel_id", "");
        [asks, tool("list_users"), list].into_iter().collect()
    };
    let few = ["user_id: list_users", "zz_channel_id: get_all"];
    assert_eq!(supplied(&of((0..1).collect()), &["remove"]), few);
    assert_eq!(supplied(&of((0..99).collect()), &["remove"]).len(), 2);
    let first = supplied(&of((0..200).collect()), &["remove"]);
    assert_eq!(first.len(), 1);
    assert_eq!(first, supplied(&of((0..200).rev().collect()), &["remove"]));
}

#[test]
fn odd_tools_do_not_take_the_time_of_others() {
    let start = std::time::Instant::now();
    let lists = (0..3000).map(|at| tool(&format!("list_{at}_users")));
    let asks = ["remove", "move"].map(|name| asks_for_users(name, 0..3000));
    let words: String = (0..30_000).map(|at| format!("w{at}_")).collect();
    let mut odd: Index = lists.chain(asks).collect();
    odd.add(tool(&format!(
        "close({words}id, {}id)",
        "source_".repeat(100_000)
    )));
    odd.add(tool("get_all").returns(format!("{words}[]")));
    let long = format!("a{}b", "_".repeat(100_000));
    odd.add(tool("open").param("page_id", format!("{long} {words}")));
    odd.add(tool("send(channel_id)"));
    odd.add(tool("list_channels"));
    assert_eq!(supplied(&odd, &["remove", "move", "close"]).len(), 1);
    assert_eq!(supplied(&odd, &["send", "remove"]).len(), 2);
    assert_eq!(supplied(&odd, &["remove", "send"]).len(), 1);
    assert_eq!(supplied(&odd, &["send"]), ["channel_id: list_channels"]);
    assert_eq!(supplied(&odd, &["open"]), [""; 0]);
    assert!(start.elapsed().as_secs() < 20);
}

#[test]
fn a_server_has_few_searches() {
    let count = |searches: usize| {
        let finds = (0..searches).map(|at| tool(&format!("search{}", "_all".repeat(at))));
        let index: Index = finds.chain([tool("open(page_id)")]).collect();
        supplied(&index, &["open"]).len()
    };
    assert_eq!((count(0), count(1), count(10), count(11)), (0, 1, 1, 0));
}

#[test]
fn a_removed_tool_supplies_nothing() {
    let mut index = index(&["send(channel_id)", "list_channels", "get_channel(name)"]);
    let best = supplied(&index, &["send"]);
    assert_eq!(best, ["channel_id: list_channels"]);
    index.remove("app", "list_channels");
    assert_eq!(supplied(&index, &["send"]), ["channel_id: get_channel"]);
    index.add(tool("list_channels"));
    assert_eq!(supplied(&index, &["send"]), best);
}
