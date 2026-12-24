//! Puts many MCP servers behind two tools: `search_tools` and `call_tool`.
//!
//! ```text
//! mcp-gateway servers.json
//! ```
//!
//! `servers.json` uses the common format:
//!
//! ```json
//! { "mcpServers": { "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"] } } }
//! ```

use anyhow::{Context, Result};
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{CallToolRequestParams, CallToolResult, JsonObject};
use rmcp::service::RunningService;
use rmcp::transport::{stdio, ConfigureCommandExt, TokioChildProcess};
use rmcp::{schemars, tool, tool_router, ErrorData, RoleClient, ServiceExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use tokio::process::Command;
use toolcue::Index;

const DEFAULT_LIMIT: usize = 5;
const MAX_LIMIT: usize = 20;
/// How many tools to add because they give ids or names that the found ones need.
const SUPPLIERS: usize = 3;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Config {
    mcp_servers: BTreeMap<String, Server>,
}

#[derive(Deserialize)]
struct Server {
    command: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: HashMap<String, String>,
}

#[derive(Default)]
struct Catalog {
    index: Index,
    definitions: HashMap<(String, String), Value>,
    clients: HashMap<String, RunningService<RoleClient, ()>>,
}

impl Catalog {
    async fn connect(&mut self, name: &str, server: Server) -> Result<()> {
        let command = Command::new(&server.command).configure(|c| {
            c.args(&server.args).envs(&server.env);
        });
        let client = ().serve(TokioChildProcess::new(command)?).await?;
        let tools = serde_json::to_value(client.list_all_tools().await?)?;
        self.index.add_json(name, &tools)?;
        for tool in tools.as_array().into_iter().flatten() {
            let key = (
                name.to_string(),
                tool["name"].as_str().unwrap_or_default().to_string(),
            );
            self.definitions.insert(key, tool.clone());
        }
        self.clients.insert(name.to_string(), client);
        Ok(())
    }
}

#[derive(Deserialize, schemars::JsonSchema)]
struct SearchRequest {
    /// What the tool should do, in a few words, or its exact name.
    query: String,
    /// How many tools to return. 5 by default.
    limit: Option<usize>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct CallRequest {
    /// The server of the tool, as search_tools returned it.
    server: String,
    /// The name of the tool, as search_tools returned it.
    name: String,
    /// The arguments, following the inputSchema of the tool.
    arguments: Option<JsonObject>,
}

#[derive(Clone)]
struct Gateway {
    catalog: Arc<Catalog>,
}

#[tool_router(server_handler)]
impl Gateway {
    #[tool(
        description = "Find tools by what they do. Returns their definitions, best first, \
                          and then tools that give ids or names which these need."
    )]
    fn search_tools(&self, Parameters(request): Parameters<SearchRequest>) -> String {
        let limit = request.limit.unwrap_or(DEFAULT_LIMIT).min(MAX_LIMIT);
        let hits = self.catalog.index.search(&request.query, limit);
        let suppliers = self.catalog.index.suppliers(&hits, SUPPLIERS);
        let definition = |server: &str, name: &str| {
            &self.catalog.definitions[&(server.to_string(), name.to_string())]
        };
        let found = hits
            .iter()
            .map(|hit| json!({ "server": hit.server, "tool": definition(hit.server, hit.name) }));
        let needed = suppliers.iter().map(|tool| {
            let definition = definition(tool.server, tool.name);
            json!({ "server": tool.server, "tool": definition, "gives": tool.param })
        });
        json!({ "tools": found.chain(needed).collect::<Vec<Value>>() }).to_string()
    }

    #[tool(description = "Call a tool that search_tools returned.")]
    async fn call_tool(
        &self,
        Parameters(request): Parameters<CallRequest>,
    ) -> Result<CallToolResult, ErrorData> {
        let client = self.catalog.clients.get(&request.server).ok_or_else(|| {
            ErrorData::invalid_params(format!("unknown server: {}", request.server), None)
        })?;
        let params = CallToolRequestParams::new(request.name)
            .with_arguments(request.arguments.unwrap_or_default());
        client
            .call_tool(params)
            .await
            .map_err(|e| ErrorData::internal_error(e.to_string(), None))
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let path = std::env::args()
        .nth(1)
        .context("usage: mcp-gateway servers.json")?;
    let config: Config = serde_json::from_str(&std::fs::read_to_string(&path)?)?;
    let mut catalog = Catalog::default();
    for (name, server) in config.mcp_servers {
        if let Err(error) = catalog.connect(&name, server).await {
            eprintln!("skipped {name}: {error:#}");
        }
    }
    eprintln!(
        "{} tools from {} servers",
        catalog.index.len(),
        catalog.clients.len()
    );
    let gateway = Gateway {
        catalog: Arc::new(catalog),
    };
    gateway.serve(stdio()).await?.waiting().await?;
    Ok(())
}
