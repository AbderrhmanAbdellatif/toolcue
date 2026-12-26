//! Puts many MCP servers behind two tools: `search_tools` and `call_tool`.
//!
//! ```text
//! mcp-gateway servers.json lessons.jsonl
//! ```
//!
//! `servers.json` uses the common format:
//!
//! ```json
//! { "mcpServers": { "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"] } } }
//! ```
//!
//! The gateway learns from the calls: when a tool that a search showed did its work, later
//! searches with the same words find it. `lessons.jsonl` keeps this for the next start. It
//! holds what the model searched for, one line for each call. Without a file, the gateway
//! forgets it all at the end.
//!
//! This is an example to build your own. The one of the Python package does more, such as
//! remote servers, and starts with `uvx --python 3.13 "toolcue[mcp]" servers.json lessons.jsonl`.

use anyhow::{Context, Result};
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{CallToolRequestParams, CallToolResult, JsonObject};
use rmcp::service::RunningService;
use rmcp::transport::{stdio, ConfigureCommandExt, TokioChildProcess};
use rmcp::{schemars, tool, tool_router, ErrorData, RoleClient, ServiceExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::sync::{Arc, Mutex, PoisonError};
use tokio::process::Command;
use toolcue::{Index, HOW_TO_SEARCH};

const DEFAULT_LIMIT: usize = 5;
const MAX_LIMIT: usize = 20;
/// How many tools to add because they give ids or names that the found ones need.
const SUPPLIERS: usize = 3;
/// How many of the last searches a call can belong to.
const SEARCHES: usize = 20;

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

/// A server and the name of one of its tools.
type Place = (String, String);

#[derive(Default)]
struct Catalog {
    index: Index,
    definitions: HashMap<Place, Value>,
    clients: HashMap<String, RunningService<RoleClient, ()>>,
}

/// A request that a tool answered, as a line of the file.
#[derive(Deserialize, Serialize)]
struct Lesson {
    request: String,
    server: String,
    name: String,
}

/// The index, and what the last searches asked and showed. One client talks to the gateway.
struct Memory {
    index: Index,
    file: Option<File>,
    /// Searches that found nothing. The model tries other words next.
    tries: Vec<String>,
    searches: VecDeque<(Vec<String>, Vec<Place>)>,
}

impl Memory {
    fn open(mut index: Index, path: Option<String>) -> Result<Self> {
        let file = match path {
            None => None,
            Some(path) => {
                let text = std::fs::read_to_string(&path).unwrap_or_default();
                for lesson in text.lines().filter_map(|l| serde_json::from_str(l).ok()) {
                    let Lesson {
                        request,
                        server,
                        name,
                    } = lesson;
                    index.learn(&request, &server, &name);
                }
                Some(OpenOptions::new().create(true).append(true).open(path)?)
            }
        };
        Ok(Memory {
            index,
            file,
            tries: Vec::new(),
            searches: VecDeque::new(),
        })
    }

    fn searched(&mut self, request: String, shown: Vec<Place>) {
        self.tries.push(request);
        if !shown.is_empty() {
            let requests = std::mem::take(&mut self.tries);
            self.searches.push_front((requests, shown));
            self.searches.truncate(SEARCHES);
        }
    }

    /// The latest search that showed this tool was right, and so were the tries before it.
    fn called(&mut self, place: &Place) -> Result<()> {
        self.tries.clear();
        let mut latest = self.searches.iter_mut();
        let Some((requests, shown)) = latest.find(|(_, shown)| shown.contains(place)) else {
            return Ok(());
        };
        shown.retain(|shown| shown != place); // The next call of it says nothing new.
        for request in requests {
            let (server, name) = place.clone();
            self.index.learn(request, &server, &name);
            if let Some(file) = &mut self.file {
                let request = request.clone();
                let lesson = serde_json::to_string(&Lesson {
                    request,
                    server,
                    name,
                })?;
                writeln!(file, "{lesson}")?;
            }
        }
        Ok(())
    }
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
    #[schemars(description = HOW_TO_SEARCH)]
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
    definitions: Arc<HashMap<Place, Value>>,
    clients: Arc<HashMap<String, RunningService<RoleClient, ()>>>,
    memory: Arc<Mutex<Memory>>,
}

#[tool_router(server_handler)]
impl Gateway {
    #[tool(
        description = "Find tools by what they do. Returns their definitions, best first, \
                          and then tools that give ids or names which these need."
    )]
    fn search_tools(&self, Parameters(request): Parameters<SearchRequest>) -> String {
        let limit = request.limit.unwrap_or(DEFAULT_LIMIT).min(MAX_LIMIT);
        let mut memory = self.memory.lock().unwrap_or_else(PoisonError::into_inner);
        let hits = memory.index.search_all(&[&request.query], limit);
        let suppliers = memory.index.suppliers(&hits, SUPPLIERS);
        let place = |server: &str, name: &str| (server.to_string(), name.to_string());
        let found = hits.iter().map(|hit| {
            let definition = &self.definitions[&place(hit.server, hit.name)];
            json!({ "server": hit.server, "tool": definition })
        });
        let needed = suppliers.iter().map(|tool| {
            let definition = &self.definitions[&place(tool.server, tool.name)];
            json!({ "server": tool.server, "tool": definition, "gives": tool.param })
        });
        let answer = json!({ "tools": found.chain(needed).collect::<Vec<Value>>() });
        let shown = hits.iter().map(|hit| place(hit.server, hit.name)).collect();
        memory.searched(request.query, shown);
        answer.to_string()
    }

    #[tool(description = "Call a tool that search_tools returned.")]
    async fn call_tool(
        &self,
        Parameters(request): Parameters<CallRequest>,
    ) -> Result<CallToolResult, ErrorData> {
        let client = self.clients.get(&request.server).ok_or_else(|| {
            ErrorData::invalid_params(format!("unknown server: {}", request.server), None)
        })?;
        let params = CallToolRequestParams::new(request.name.clone())
            .with_arguments(request.arguments.unwrap_or_default());
        let result = client
            .call_tool(params)
            .await
            .map_err(|e| ErrorData::internal_error(e.to_string(), None))?;
        if result.is_error != Some(true) {
            let mut memory = self.memory.lock().unwrap_or_else(PoisonError::into_inner);
            if let Err(error) = memory.called(&(request.server, request.name)) {
                eprintln!("a lesson was not saved: {error:#}");
            }
        }
        Ok(result)
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let mut arguments = std::env::args().skip(1);
    let path = arguments
        .next()
        .context("usage: mcp-gateway servers.json [lessons.jsonl]")?;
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
        definitions: Arc::new(catalog.definitions),
        clients: Arc::new(catalog.clients),
        memory: Arc::new(Mutex::new(Memory::open(catalog.index, arguments.next())?)),
    };
    gateway.serve(stdio()).await?.waiting().await?;
    Ok(())
}
