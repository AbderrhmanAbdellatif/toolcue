use serde_json::Value;
use std::path::Path;

pub struct Definition {
    pub name: String,
    pub server: String,
    pub description: String,
    pub schema: Value,
}

pub struct Request {
    pub text: String,
    pub needed: Vec<Vec<usize>>,
}

pub struct Dataset {
    pub name: String,
    pub tuning: bool,
    pub tools: Vec<Definition>,
    pub requests: Vec<Request>,
}

impl Dataset {
    pub fn read(path: &Path) -> Dataset {
        let text = std::fs::read_to_string(path).expect("run benchmark/prepare.py first");
        let value: Value = serde_json::from_str(&text).expect("valid JSON");
        let string = |v: &Value| v.as_str().unwrap_or_default().to_string();
        let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
        Dataset {
            name: string(&value["name"]),
            tuning: value["role"] == "dev",
            tools: list(&value["tools"])
                .iter()
                .map(|t| Definition {
                    name: string(&t["name"]),
                    server: string(&t["server"]),
                    description: string(&t["description"]),
                    schema: t["schema"].clone(),
                })
                .collect(),
            requests: list(&value["queries"])
                .iter()
                .map(|q| Request {
                    text: string(&q["q"]),
                    needed: list(&q["gold"])
                        .iter()
                        .map(|g| {
                            list(g)
                                .iter()
                                .filter_map(|i| i.as_u64().map(|i| i as usize))
                                .collect()
                        })
                        .collect(),
                })
                .collect(),
        }
    }
}
