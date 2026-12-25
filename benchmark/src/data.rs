use serde_json::Value;
use std::collections::HashSet;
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
    /// Whether the request and the needed tool are written in different scripts.
    pub other_script: bool,
    /// The request of the user, when a model wrote the text.
    pub original: String,
    /// The tools that a recorded agent got for this search, and whether it was its first one.
    pub shown: Vec<usize>,
    pub first: bool,
}

pub struct Dataset {
    pub name: String,
    pub tuning: bool,
    pub tools: Vec<Definition>,
    /// Earlier requests, in the one set that has them apart.
    pub past: Vec<Request>,
    pub requests: Vec<Request>,
}

impl Dataset {
    pub fn read(path: &Path) -> Dataset {
        let text = std::fs::read_to_string(path).expect("run benchmark/prepare.py first");
        let value: Value = serde_json::from_str(&text).expect("valid JSON");
        let string = |v: &Value| v.as_str().unwrap_or_default().to_string();
        let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
        let places = |v: &Value| -> Vec<usize> {
            let numbers = list(v).into_iter().filter_map(|i| i.as_u64());
            numbers.map(|i| i as usize).collect()
        };
        let requests = |v: &Value| -> Vec<Request> {
            list(v)
                .iter()
                .map(|q| Request {
                    text: string(&q["q"]),
                    needed: list(&q["gold"]).iter().map(places).collect(),
                    other_script: q["other_script"] == true,
                    original: string(&q["request"]),
                    shown: places(&q["shown"]),
                    first: q["first"] == true,
                })
                .collect()
        };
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
            past: requests(&value["past"]),
            requests: requests(&value["queries"]),
        }
    }

    /// The same requests as a few words, closer to what a model writes.
    pub fn without_fillers(mut self) -> Dataset {
        for request in &mut self.requests {
            let short = without_fillers(&request.text);
            if !short.is_empty() {
                request.text = short;
            }
        }
        self
    }
}

fn without_fillers(text: &str) -> String {
    let fillers: HashSet<&str> = include_str!("../fillers.txt").split_whitespace().collect();
    let words: Vec<&str> = text
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .filter(|word| !word.is_empty() && !fillers.contains(word.to_lowercase().as_str()))
        .collect();
    words.join(" ")
}
