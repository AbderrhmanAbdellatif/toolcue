use rmcp::model::{CallToolRequestParams, JsonObject};
use rmcp::service::RunningService;
use rmcp::transport::{ConfigureCommandExt, TokioChildProcess};
use rmcp::{RoleClient, ServiceExt};
use serde_json::{json, Value};
use tokio::process::Command;

struct Client(RunningService<RoleClient, ()>);

impl Client {
    async fn call(&self, name: &'static str, arguments: Value) -> Value {
        let arguments: JsonObject = serde_json::from_value(arguments).unwrap();
        let params = CallToolRequestParams::new(name).with_arguments(arguments);
        serde_json::to_value(self.0.call_tool(params).await.unwrap()).unwrap()
    }

    async fn search(&self, query: &str) -> Vec<(String, String)> {
        let result = self
            .call("search_tools", json!({ "query": query, "limit": 3 }))
            .await;
        let text = result["content"][0]["text"].as_str().unwrap();
        let found: Value = serde_json::from_str(text).unwrap();
        let text = |v: &Value| v.as_str().unwrap().to_string();
        found["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| (text(&t["server"]), text(&t["tool"]["name"])))
            .collect()
    }
}

#[tokio::test]
#[ignore = "downloads three MCP servers with npx"]
async fn official_servers_behind_two_tools() {
    let folder = std::env::temp_dir().join(format!("toolcue-gateway-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("note.txt"), "found through the gateway").unwrap();
    let npx = |package: &str, more: &[&str]| {
        let mut args = vec!["-y".to_string(), format!("@modelcontextprotocol/{package}")];
        args.extend(more.iter().map(|a| a.to_string()));
        json!({ "command": "npx", "args": args })
    };
    let config = json!({ "mcpServers": {
        "files": npx("server-filesystem", &[folder.to_str().unwrap()]),
        "memory": npx("server-memory", &[]),
        "everything": npx("server-everything", &[]),
        "broken": { "command": "this-program-does-not-exist" }
    }});
    let path = folder.join("servers.json");
    std::fs::write(&path, config.to_string()).unwrap();

    let start = || async {
        let command = Command::new(env!("CARGO_BIN_EXE_mcp-gateway")).configure(|c| {
            c.arg(&path).arg(folder.join("lessons.jsonl"));
        });
        let gateway = TokioChildProcess::new(command).unwrap();
        Client(().serve(gateway).await.unwrap())
    };
    let client = start().await;

    let mut tools: Vec<String> = client
        .0
        .list_all_tools()
        .await
        .unwrap()
        .iter()
        .map(|t| t.name.to_string())
        .collect();
    tools.sort();
    assert_eq!(tools, ["call_tool", "search_tools"]);

    let first = |found: Vec<(String, String)>| found.into_iter().next().unwrap();
    let pair = |a: &str, b: &str| (a.to_string(), b.to_string());
    assert_eq!(
        first(client.search("create a directory").await),
        pair("files", "create_directory")
    );
    assert_eq!(
        first(client.search("mcp__memory__read_graph").await),
        pair("memory", "read_graph")
    );
    assert_eq!(
        first(client.search("echo").await),
        pair("everything", "echo")
    );
    assert!(client.search("quantum chromodynamics").await.is_empty());

    let read = json!({ "server": "files", "name": "read_text_file",
                       "arguments": { "path": folder.join("note.txt") } });
    let result = client.call("call_tool", read.clone()).await;
    assert!(
        result.to_string().contains("found through the gateway"),
        "{result}"
    );

    // The search for "what did they scribble" finds nothing, and the next one is the same need.
    assert!(client.search("what did they scribble").await.is_empty());
    let found = client.search("read the text of a file").await;
    assert!(
        found.contains(&pair("files", "read_text_file")),
        "{found:?}"
    );
    let missing = json!({ "server": "files", "name": "read_text_file",
                          "arguments": { "path": folder.join("missing.txt") } });
    client.call("call_tool", missing).await;
    assert!(client.search("what did they scribble").await.is_empty());
    assert!(!client.search("read the text of a file").await.is_empty());
    client.call("call_tool", read).await;
    let scribbled = vec![pair("files", "read_text_file")];
    assert_eq!(client.search("what did they scribble").await, scribbled);
    client.0.cancel().await.unwrap();

    let again = start().await;
    assert_eq!(again.search("what did they scribble").await, scribbled);
    again.0.cancel().await.unwrap();
    std::fs::remove_dir_all(&folder).unwrap();
}
