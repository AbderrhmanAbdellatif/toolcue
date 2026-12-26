use crate::data::Definition;
use crate::methods;
use serde_json::{json, Map, Value};

/// The searches that `toolcue check` has too, by their names here and there.
const NAMES: &[(&str, &str)] = &[
    ("Codex, MCP tools", "Codex"),
    ("Ratel (BM25)", "Ratel"),
    ("rig", "rig"),
];

/// Prints what they find in the cases that `ported.mjs` has written.
pub fn print(file: &str) {
    let text = std::fs::read_to_string(file).expect("run node ported.mjs cases first");
    let cases: Vec<Value> = serde_json::from_str(&text).expect("valid JSON");
    let string = |value: &Value| value.as_str().unwrap_or_default().to_string();
    let mut found = Map::new();
    for (own, name) in NAMES {
        let Some((_, build)) = methods::all().into_iter().find(|(name, _)| name == own) else {
            continue;
        };
        let lists = cases.iter().map(|case| {
            let tools: Vec<Definition> = case["tools"]
                .as_array()
                .expect("a list")
                .iter()
                .map(|tool| Definition {
                    name: string(&tool["name"]),
                    server: string(&tool["server"]),
                    description: string(&tool["description"]),
                    schema: tool["schema"].clone(),
                })
                .collect();
            let search = build(&tools);
            let texts = case["texts"].as_array().expect("a list");
            texts
                .iter()
                .map(|text| search(&string(text)))
                .collect::<Vec<_>>()
        });
        found.insert(name.to_string(), json!(lists.collect::<Vec<_>>()));
    }
    println!("{}", Value::Object(found));
}
