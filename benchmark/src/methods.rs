use crate::data::Definition;
use serde_json::Value;
use std::cmp::Reverse;
use std::collections::HashMap;

pub const LIMIT: usize = 10;

pub type Search = Box<dyn Fn(&str) -> Vec<usize>>;
pub type Method = (&'static str, fn(&[Definition]) -> Search);

pub fn all() -> Vec<Method> {
    vec![
        ("zeroclaw", zeroclaw),
        ("rig", rig),
        ("Codex, MCP tools", codex_mcp),
        ("Codex, function tools", codex_function),
        #[cfg(feature = "ratel")]
        ("Ratel (BM25)", ratel),
        ("toolcue", toolcue),
    ]
}

pub fn toolcue(tools: &[Definition]) -> Search {
    with_toolcue(tools, |index, request| index.search(request, LIMIT))
}

/// With one search in each line.
pub fn toolcue_several(tools: &[Definition]) -> Search {
    with_toolcue(tools, |index, lines| index.search_all(&[lines], LIMIT))
}

fn with_toolcue(
    tools: &[Definition],
    search: for<'a> fn(&'a toolcue::Index, &str) -> Vec<toolcue::Hit<'a>>,
) -> Search {
    let servers = servers(tools);
    let index = build(tools);
    let places: HashMap<(String, String), usize> = servers
        .into_iter()
        .zip(tools)
        .enumerate()
        .map(|(i, (server, tool))| ((server, tool.name.clone()), i))
        .collect();
    Box::new(move |request| {
        search(&index, request)
            .iter()
            .map(|hit| places[&(hit.server.to_string(), hit.name.to_string())])
            .collect()
    })
}

pub fn build(tools: &[Definition]) -> toolcue::Index {
    servers(tools)
        .into_iter()
        .zip(tools)
        .map(|(server, tool)| {
            toolcue::Tool::new(&tool.name)
                .server(server)
                .description(&tool.description)
                .schema(&tool.schema)
        })
        .collect()
}

/// Some datasets hold different tools with the same name. A mark without letters
/// keeps them apart and adds nothing to search for.
pub fn servers(tools: &[Definition]) -> Vec<String> {
    let mut seen: HashMap<(&str, &str), usize> = HashMap::new();
    tools
        .iter()
        .map(|t| {
            let count = seen.entry((&t.server, &t.name)).or_default();
            *count += 1;
            t.server.clone() + &"#".repeat(*count - 1)
        })
        .collect()
}

fn api_name(name: &str) -> String {
    name.replace(
        |c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'),
        "_",
    )
}

fn schema_text(schema: &Value, out: &mut Vec<String>) {
    out.extend(
        schema
            .get("description")
            .and_then(Value::as_str)
            .map(str::to_string),
    );
    if let Some(map) = schema.get("properties").and_then(Value::as_object) {
        for (name, value) in map {
            out.push(name.clone());
            schema_text(value, out);
        }
    }
    if let Some(items) = schema.get("items") {
        schema_text(items, out);
    }
    if let Some(variants) = schema.get("anyOf").and_then(Value::as_array) {
        variants
            .iter()
            .for_each(|variant| schema_text(variant, out));
    }
}

fn bm25(texts: Vec<String>) -> Search {
    let texts: Vec<&str> = texts.iter().map(String::as_str).collect();
    let embedder =
        bm25::EmbedderBuilder::<u32>::with_fit_to_corpus(bm25::Language::English, &texts).build();
    let mut scorer = bm25::Scorer::<usize>::new();
    for (i, text) in texts.iter().enumerate() {
        scorer.upsert(&i, embedder.embed(text));
    }
    Box::new(move |request| {
        let mut found = scorer.matches(&embedder.embed(request));
        found.sort_by(|a, b| b.score.total_cmp(&a.score).then(a.id.cmp(&b.id)));
        found.into_iter().take(LIMIT).map(|d| d.id).collect()
    })
}

fn codex_mcp(tools: &[Definition]) -> Search {
    bm25(
        tools
            .iter()
            .map(|t| {
                let name = api_name(&t.name);
                let server = if t.server.is_empty() {
                    "tools"
                } else {
                    &t.server
                };
                let mut params: Vec<&str> =
                    match t.schema.get("properties").and_then(Value::as_object) {
                        Some(map) => map.keys().map(String::as_str).collect(),
                        None => Vec::new(),
                    };
                params.sort_unstable();
                let params = params.join(" ");
                format!(
                    "mcp__{server}{name} {name} {name} {server} {} {params}",
                    t.description
                )
            })
            .collect(),
    )
}

fn codex_function(tools: &[Definition]) -> Search {
    bm25(
        tools
            .iter()
            .map(|t| {
                let name = api_name(&t.name);
                let mut words = vec![name.clone(), name.replace('_', " "), t.description.clone()];
                schema_text(&t.schema, &mut words);
                words.join(" ")
            })
            .collect(),
    )
}

/// The `server__tool` names that zeroclaw and rig give to MCP tools, in the
/// order in which both list tools with equal scores.
fn full_names(tools: &[Definition]) -> Vec<(String, usize)> {
    let mut names: Vec<(String, usize)> = tools
        .iter()
        .enumerate()
        .map(|(i, tool)| match tool.server.as_str() {
            "" => (tool.name.clone(), i),
            server => (format!("{server}__{}", tool.name), i),
        })
        .collect();
    names.sort_unstable();
    names
}

fn ranked<T>(tools: &[(T, usize)], score: impl Fn(&T) -> usize) -> Vec<usize> {
    let mut scored: Vec<(usize, usize)> = tools
        .iter()
        .map(|(tool, i)| (score(tool), *i))
        .filter(|(score, _)| *score > 0)
        .collect();
    scored.sort_by_key(|(score, _)| Reverse(*score));
    scored.into_iter().take(LIMIT).map(|(_, i)| i).collect()
}

fn zeroclaw(tools: &[Definition]) -> Search {
    let texts: Vec<(String, usize)> = full_names(tools)
        .into_iter()
        .map(|(name, i)| {
            let mut description = tools[i].description.trim().to_string();
            if let Some((end, _)) = description.char_indices().nth(1024) {
                description.truncate(end);
                description.push_str("...");
            }
            (format!("{name} {description}").to_ascii_lowercase(), i)
        })
        .collect();
    Box::new(move |request| {
        let words: Vec<String> = request
            .split_whitespace()
            .map(str::to_ascii_lowercase)
            .collect();
        ranked(&texts, |text| {
            words.iter().filter(|w| text.contains(w.as_str())).count()
        })
    })
}

fn rig(tools: &[Definition]) -> Search {
    fn words(text: &str) -> Vec<String> {
        text.split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
            .map(str::to_lowercase)
            .collect()
    }
    let parts: Vec<_> = full_names(tools)
        .into_iter()
        .map(|(name, i)| {
            let description = words(&tools[i].description);
            ((name.to_lowercase(), words(&name), description), i)
        })
        .collect();
    Box::new(move |request| {
        let asked = words(request);
        ranked(&parts, |(name, name_words, description)| {
            asked
                .iter()
                .map(|w| match () {
                    _ if name_words.contains(w) => 3,
                    _ if name.contains(w.as_str()) => 2,
                    _ if description.contains(w) => 1,
                    _ => 0,
                })
                .sum()
        })
    })
}

#[cfg(feature = "ratel")]
fn ratel(tools: &[Definition]) -> Search {
    let mut registry = ratel_ai_core::ToolRegistry::new();
    for (i, t) in tools.iter().enumerate() {
        registry.register(ratel_ai_core::Tool {
            id: i.to_string(),
            name: t.name.clone(),
            description: t.description.clone(),
            experimental_searchable_description: None,
            input_schema: serde_json::from_value(t.schema.clone()).expect("a JSON Schema object"),
            output_schema: Default::default(),
        });
    }
    Box::new(move |request| {
        let found = registry.search(request, LIMIT);
        found
            .iter()
            .filter_map(|h| h.tool_id.to_string().parse().ok())
            .collect()
    })
}
