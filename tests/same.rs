#![cfg(feature = "json")]
//! The npm package repeats the ranking in TypeScript. Both must give the results in `same.json`.

use serde_json::{json, Map, Value};
use toolcue::{Hit, Index};

const FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/same.json");

fn index(servers: &Value) -> Index {
    let mut index = Index::new();
    for part in servers.as_array().unwrap() {
        let server = part["server"].as_str().unwrap();
        index.add_json(server, &part["tools"]).unwrap();
    }
    index
}

fn hits(index: &Index, request: &str) -> Vec<(String, String, f64, bool)> {
    index
        .search(request, 8)
        .iter()
        .map(|hit| {
            let score = hit.score.to_string().parse().unwrap();
            (hit.server.into(), hit.name.into(), score, hit.exact)
        })
        .collect()
}

fn suppliers(index: &Index, tools: &Value) -> Value {
    let places: Vec<(&str, &str)> = tools
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| (tool[0].as_str().unwrap(), tool[1].as_str().unwrap()))
        .collect();
    let hits: Vec<Hit> = places.iter().map(|(s, n)| Hit::named(s, n)).collect();
    index
        .suppliers(&hits, 8)
        .iter()
        .map(|s| json!([s.server, s.name, s.param, s.needed_by]))
        .collect()
}

#[test]
fn the_results_are_those_in_the_file() {
    let text = std::fs::read_to_string(FILE).unwrap();
    let mut file: Map<String, Value> = serde_json::from_str(&text).unwrap();
    let index = index(&file["servers"]);
    let mut taught = index.clone();
    for lesson in file["lessons"].as_array().unwrap() {
        let [request, server, name] = [0, 1, 2].map(|at| lesson[at].as_str().unwrap());
        taught.learn(request, server, name);
    }
    let supply = self::index(&file["supply"]);
    if std::env::var_os("UPDATE_SAME").is_some() {
        for search in file["searches"].as_array_mut().unwrap() {
            search["hits"] = json!(hits(&index, search["request"].as_str().unwrap()));
        }
        for search in file["learned"].as_array_mut().unwrap() {
            search["hits"] = json!(hits(&taught, search["request"].as_str().unwrap()));
        }
        for case in file["suppliers"].as_array_mut().unwrap() {
            case["found"] = suppliers(&supply, &case["for"]);
        }
        std::fs::write(FILE, lines(&file)).unwrap();
    }
    for case in file["suppliers"].as_array().unwrap() {
        assert_eq!(suppliers(&supply, &case["for"]), case["found"], "{case}");
    }
    let of = |list: &str| file[list].as_array().unwrap().iter();
    let plain = of("searches").map(|search| (&index, search));
    for (index, search) in plain.chain(of("learned").map(|search| (&taught, search))) {
        let request = search["request"].as_str().unwrap();
        let expected = search["hits"].as_array().unwrap();
        let found = hits(index, request);
        assert_eq!(found.len(), expected.len(), "{request}");
        for ((server, name, score, exact), hit) in found.iter().zip(expected) {
            assert_eq!(
                json!([server, name, exact]),
                json!([hit[0], hit[1], hit[3]]),
                "{request}"
            );
            let difference = (score - hit[2].as_f64().unwrap()).abs();
            assert!(difference <= 1e-5 * score, "{request}: {name} has {score}");
        }
    }
}

/// One line for each tool and each result, so that a change is easy to read.
fn lines(file: &Map<String, Value>) -> String {
    let joined = |list: &Value| -> String {
        let items = list.as_array().unwrap().iter();
        items.map(Value::to_string).collect::<Vec<_>>().join(",\n")
    };
    let servers = |list: &Value| -> String {
        let parts = list.as_array().unwrap().iter().map(|part| {
            let tools = joined(&part["tools"]);
            format!("{{\"server\": {}, \"tools\": [\n{tools}]}}", part["server"])
        });
        parts.collect::<Vec<_>>().join(",\n")
    };
    format!(
        "{{\n\"about\": {},\n\"servers\": [\n{}],\n\"searches\": [\n{}],\n\"lessons\": [\n{}],\n\"learned\": [\n{}],\n\"supply\": [\n{}],\n\"suppliers\": [\n{}]\n}}\n",
        file["about"],
        servers(&file["servers"]),
        joined(&file["searches"]),
        joined(&file["lessons"]),
        joined(&file["learned"]),
        servers(&file["supply"]),
        joined(&file["suppliers"]),
    )
}
