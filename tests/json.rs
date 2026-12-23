#![cfg(feature = "json")]

use serde_json::{json, Value};
use toolcue::{Index, JsonError};

fn schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "city": { "type": "string", "description": "Where to look" },
            "unit": { "type": "string", "enum": ["celsius", "fahrenheit"] }
        }
    })
}

fn finds_weather(server: &str, tools: &Value) {
    let mut index = Index::new();
    assert_eq!(index.add_json(server, tools), Ok(1), "{tools}");
    for request in ["forecast", "weather", "city", "look", "fahrenheit"] {
        let hits = index.search(request, 1);
        assert_eq!(hits.len(), 1, "{request} in {tools}");
        assert_eq!(hits[0].name, "get_weather");
        assert_eq!(hits[0].server, server);
    }
}

#[test]
fn every_format_is_read() {
    let mcp = json!({ "name": "get_weather", "description": "Forecast.", "inputSchema": schema() });
    let anthropic =
        json!({ "name": "get_weather", "description": "Forecast.", "input_schema": schema() });
    let responses = json!({ "type": "function", "name": "get_weather", "description": "Forecast.", "parameters": schema() });
    let chat = json!({ "type": "function", "function": { "name": "get_weather", "description": "Forecast.", "parameters": schema() } });
    for tool in [&mcp, &anthropic, &responses, &chat] {
        finds_weather("weather-server", tool);
        finds_weather("", &json!([tool]));
        finds_weather("s", &json!({ "tools": [tool] }));
    }
    finds_weather(
        "s",
        &json!({ "jsonrpc": "2.0", "id": 1, "result": { "tools": [mcp] } }),
    );
    let gemini =
        json!({ "name": "get_weather", "description": "Forecast.", "parameters": schema() });
    finds_weather("s", &json!([{ "functionDeclarations": [gemini] }]));
    finds_weather("s", &json!({ "function_declarations": [gemini] }));
}

#[test]
fn an_openai_namespace_is_a_server() {
    let mut index = Index::new();
    let added = index.add_json(
        "default",
        &json!([
            { "type": "namespace", "name": "crm", "description": "Customers", "tools": [
                { "type": "function", "name": "get_customer", "parameters": {} }
            ]},
            { "type": "function", "name": "get_time" }
        ]),
    );
    assert_eq!(added, Ok(2));
    assert!(index.contains("crm", "get_customer"));
    assert!(index.contains("default", "get_time"));
}

#[test]
fn titles_are_read() {
    let mut index = Index::new();
    index
        .add_json(
            "",
            &json!([
                { "name": "t1", "title": "Currency converter" },
                { "name": "t2", "annotations": { "title": "Language detector" } }
            ]),
        )
        .unwrap();
    assert_eq!(index.search("currency", 1)[0].name, "t1");
    assert_eq!(index.search("language", 1)[0].name, "t2");
}

#[test]
fn nested_and_shared_schemas_are_read() {
    let mut index = Index::new();
    index
        .add_json(
            "",
            &json!({ "name": "book", "inputSchema": {
                "type": "object",
                "properties": {
                    "guests": { "type": "array", "items": { "type": "object", "properties": {
                        "passport": { "type": "string", "description": "Travel document" }
                    }}},
                    "room": { "anyOf": [{ "type": "string", "enum": ["penthouse", "basement"] }, { "type": "null" }] },
                    "meal": { "$ref": "#/$defs/Meal" },
                    "address": { "$ref": "#/$defs/Address" },
                    "kind": { "const": "reservation" }
                },
                "$defs": {
                    "Meal": { "type": "string", "enum": ["breakfast", "dinner"] },
                    "Address": { "type": "object", "properties": { "postcode": { "type": "string" } } }
                }
            }}),
        )
        .unwrap();
    for request in [
        "passport",
        "travel",
        "penthouse",
        "breakfast",
        "postcode",
        "reservation",
    ] {
        assert_eq!(index.search(request, 1).len(), 1, "{request}");
    }
}

fn nest(levels: usize, inner: Value, wrap: impl Fn(Value) -> Value) -> Value {
    (0..levels).fold(inner, |value, _| wrap(value))
}

#[test]
fn deep_nesting_is_cut_off() {
    let find = |schema: Value| {
        let mut index = Index::new();
        let tool = json!({ "name": "tree", "inputSchema": schema });
        assert_eq!(index.add_json("", &tool), Ok(1));
        index.search("treasure", 1).len()
    };
    let named = json!({ "properties": { "treasure": {} } });
    let valued = json!({ "enum": ["treasure"] });
    let object = |v| json!({ "properties": { "child": v } });
    let list = |v| json!({ "items": v });
    let either = |v| json!({ "anyOf": [v] });
    let shared = |v| json!({ "$defs": { "Part": v } });
    for wrap in [&object as &dyn Fn(Value) -> Value, &list, &either, &shared] {
        assert_eq!(find(nest(5, named.clone(), wrap)), 1);
        assert_eq!(find(nest(100, named.clone(), wrap)), 0);
    }
    assert_eq!(find(object(nest(5, valued.clone(), either))), 1);
    assert_eq!(find(object(nest(100, valued, either))), 0);
}

#[test]
fn deep_lists_are_an_error() {
    let mut index = Index::new();
    let tool = json!({ "name": "deep" });
    assert_eq!(
        index.add_json("", &nest(5, tool.clone(), |v| json!([v]))),
        Ok(1)
    );
    for wrap in [
        &(|v| json!([v])) as &dyn Fn(Value) -> Value,
        &|v| json!({ "tools": v }),
        &|v| json!({ "result": v }),
    ] {
        let deep = nest(100, tool.clone(), wrap);
        assert_eq!(index.add_json("", &deep), Err(JsonError::NotATool));
    }
}

#[test]
fn errors_add_nothing() {
    let mut index = Index::new();
    assert_eq!(index.add_json("", &json!("text")), Err(JsonError::NotATool));
    assert_eq!(index.add_json("", &json!(null)), Err(JsonError::NotATool));
    assert_eq!(index.add_json("", &json!([1])), Err(JsonError::NotATool));
    let second = json!([{ "name": "good" }, { "description": "no name" }]);
    assert_eq!(index.add_json("", &second), Err(JsonError::NoName(1)));
    assert_eq!(
        index.add_json("", &json!([{ "name": "" }])),
        Err(JsonError::NoName(0))
    );
    assert!(index.is_empty());
    assert_eq!(index.add_json("", &json!([])), Ok(0));
    assert_eq!(
        JsonError::NoName(1).to_string(),
        "the tool at position 1 has no name"
    );
}

#[test]
fn odd_values_are_skipped() {
    let mut index = Index::new();
    let added = index.add_json(
        "",
        &json!({ "name": "odd", "description": 5, "title": null, "inputSchema": {
            "properties": { "a": true, "b": { "enum": [1, null, "yes"] }, "c": { "items": false } },
            "additionalProperties": false
        }}),
    );
    assert_eq!(added, Ok(1));
    assert_eq!(index.search("yes", 1)[0].name, "odd");
}
