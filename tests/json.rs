#![cfg(feature = "json")]

use serde_json::{json, Value};
use toolcue::{Hit, Index, JsonError};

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

/// The supplier of the first tool, among `list_customers` and `read_order`.
fn supplier(arguments: Value, result: Value) -> Option<(String, String)> {
    let mut index = Index::new();
    let tools = json!([
        { "name": "refund", "inputSchema": arguments },
        { "name": "list_customers" },
        { "name": "read_order", "outputSchema": result }
    ]);
    index.add_json("shop", &tools).unwrap();
    let suppliers = index.suppliers(&[Hit::named("shop", "refund")], 9);
    assert!(suppliers.len() < 2);
    suppliers
        .first()
        .map(|s| (s.param.to_string(), s.name.to_string()))
}

fn asks(param: &str, schema: Value) -> Value {
    json!({ "type": "object", "properties": { param: schema }, "required": [param] })
}

#[test]
fn required_parameters_are_read() {
    let text = || json!({ "type": "string" });
    let from = |arguments: Value| supplier(arguments, Value::Null);
    let listed = |param: &str| Some((param.to_string(), "list_customers".to_string()));

    assert_eq!(from(asks("customer_id", text())), listed("customer_id"));
    assert_eq!(from(asks("customer", text())), listed("customer"));
    for text_or_null in [
        json!({ "anyOf": [{ "type": "string" }, { "type": "null" }] }),
        json!({ "type": ["string", "null"] }),
    ] {
        assert_eq!(from(asks("customer", text_or_null)), listed("customer"));
    }
    let optional =
        json!({ "properties": { "customer_id": text(), "note": text() }, "required": ["note"] });
    assert_eq!(from(optional), None);
    let odd = json!({ "properties": { "customer_id": true }, "required": "customer_id" });
    assert_eq!(from(odd), listed("customer_id"));
}

#[test]
fn fixed_values_need_no_supplier() {
    let from = |schema: Value| supplier(asks("customer", schema), Value::Null);
    for fixed in [
        json!({ "enum": ["new", "old"] }),
        json!({ "enum": [1, 2] }),
        json!({ "const": 1 }),
        json!({ "type": "boolean" }),
        json!({ "type": ["boolean", "null"] }),
        json!({ "anyOf": [{ "type": "boolean" }, { "type": "null" }] }),
        json!({ "type": "array", "items": { "enum": ["new", "old"] } }),
    ] {
        assert_eq!(from(fixed.clone()), None, "{fixed}");
    }
    let mut shared = asks("customer", json!({ "$ref": "#/$defs/Kind" }));
    shared["$defs"] = json!({ "Kind": { "enum": ["new", "old"] } });
    assert_eq!(supplier(shared, Value::Null), None);
}

#[test]
fn the_fields_of_a_single_object_are_the_parameters() {
    let inner = asks("customer_id", json!({ "type": "string" }));
    let listed = Some(("customer_id".to_string(), "list_customers".to_string()));
    assert_eq!(supplier(asks("params", inner.clone()), Value::Null), listed);

    let mut model = asks("params", json!({ "$ref": "#/$defs/Refund" }));
    model["$defs"] = json!({ "Refund": inner });
    assert_eq!(supplier(model, Value::Null), listed);
    let whole = json!({ "$ref": "#/definitions/Refund", "definitions": { "Refund": inner } });
    assert_eq!(supplier(whole, Value::Null), listed);

    let mut two = asks("params", inner);
    two["properties"]["note"] = json!({ "type": "string" });
    assert_eq!(supplier(two, Value::Null), None);
    let endless = json!({ "$ref": "#", "properties": { "params": { "$ref": "#" } } });
    assert_eq!(supplier(endless, Value::Null), None);
}

#[test]
fn results_say_which_ids_they_hold() {
    let gives = |result: Value| {
        let mut index = Index::new();
        let tools = json!([
            { "name": "refund", "inputSchema": asks("customer_id", json!({})) },
            { "name": "read_order", "outputSchema": result }
        ]);
        index.add_json("shop", &tools).unwrap();
        index.suppliers(&[Hit::named("shop", "refund")], 9).len() == 1
    };
    let object = |name: &str, schema: Value| json!({ "properties": { name: schema } });
    let id = || object("id", json!({ "type": "string" }));
    let list = |items: Value| json!({ "type": "array", "items": items });
    let maybe = |schema: Value| json!({ "anyOf": [schema, { "type": "null" }] });

    assert!(gives(object("customer_id", json!({}))));
    assert!(gives(object("customer", id())));
    assert!(gives(object("customer", maybe(id()))));
    assert!(gives(object("customers", list(id()))));
    assert!(gives(object("customers", maybe(list(json!({}))))));
    assert!(gives(object("result", object("customer", id()))));
    assert!(!gives(id()));
    assert!(!gives(object("customer", json!({}))));
    assert!(!gives(object("order", id())));

    let mut shared = object("customer", json!({ "$ref": "#/$defs/Person" }));
    shared["$defs"] = json!({ "Person": id() });
    assert!(gives(shared));
    let mut shared = object("customers", json!({ "$ref": "#/$defs/People" }));
    shared["$defs"] = json!({ "People": list(json!({})) });
    assert!(gives(shared));
}

#[test]
fn a_result_that_refers_to_itself_is_read_once() {
    let again = vec![json!({ "$ref": "#/$defs/Node" }); 50];
    let node = json!({ "properties": { "next": { "anyOf": again }, "all": { "allOf": again } } });
    let result = json!({ "$ref": "#/$defs/Node", "$defs": { "Node": node } });
    let fields = (0..1000).map(|at| (format!("field_{at}"), json!({ "$ref": "#" })));
    let wide = json!({ "properties": Value::Object(fields.collect()) });
    let start = std::time::Instant::now();
    for result in [result, wide] {
        assert!(supplier(asks("customer_id", json!({})), result).is_some());
    }
    assert!(start.elapsed().as_secs() < 2);
}
