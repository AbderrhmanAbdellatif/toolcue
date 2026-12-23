//! Lets a [rig](https://docs.rs/rig) agent pick its tools by keyword.
//!
//! `AgentBuilder::retrieved_tools` sends the model only the tools that an index
//! finds for each request. The indexes that come with rig need an embedding
//! model. `ToolIndex` below needs none:
//!
//! ```text
//! let agent = AgentBuilder::new(model)
//!     .retrieved_tools(5, ToolIndex::new(&tools), tools)
//!     .build();
//! ```
//!
//! Try it: `cargo run -- "email the report to Ana"`

use rig::tool::server::ToolServer;
use rig::tool::{DynamicTool, ToolOutput, ToolSet};
use rig::vector_store::request::{Filter, VectorSearchRequest};
use rig::vector_store::{
    VectorSearchIdResult, VectorSearchResult, VectorStoreError, VectorStoreIndex,
};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

/// Finds the tools of a request by their words.
pub struct ToolIndex(toolcue::Index);

impl ToolIndex {
    pub fn new(tools: &ToolSet) -> Self {
        let definitions = tools.tool_definitions();
        let index = definitions.iter().map(|definition| {
            toolcue::Tool::new(definition.name.as_str())
                .description(&definition.description)
                .schema(&definition.parameters)
        });
        ToolIndex(index.collect())
    }
}

impl VectorStoreIndex for ToolIndex {
    type Filter = Filter<Value>;

    async fn top_n_ids(
        &self,
        request: VectorSearchRequest<Self::Filter>,
    ) -> Result<Vec<VectorSearchIdResult>, VectorStoreError> {
        let hits = self.0.search(request.query(), request.samples() as usize);
        Ok(hits
            .iter()
            .map(|hit| VectorSearchIdResult {
                score: hit.score.into(),
                id: hit.name.to_string(),
            })
            .collect())
    }

    /// An agent asks for the names of tools and never for documents.
    async fn top_n<T: DeserializeOwned + Send>(
        &self,
        _: VectorSearchRequest<Self::Filter>,
    ) -> Result<Vec<VectorSearchResult<T>>, VectorStoreError> {
        Ok(Vec::new())
    }
}

fn office_tools() -> ToolSet {
    let mut tools = ToolSet::default();
    for (name, description, properties) in [
        (
            "create_event",
            "Add an event to the calendar.",
            json!({ "start": {} }),
        ),
        (
            "sendEmail",
            "Send a message with files.",
            json!({ "recipient": {} }),
        ),
        (
            "search_files",
            "Find a file by its name.",
            json!({ "pattern": {} }),
        ),
        ("get_weather", "Forecast for a city.", json!({ "city": {} })),
    ] {
        tools.add_dynamic_tool(DynamicTool::new(
            name.try_into().expect("a name"),
            description,
            json!({ "type": "object", "properties": properties }),
            |_| Box::pin(async { Ok(ToolOutput::text("done")) }),
        ));
    }
    tools
}

async fn tools_for(request: &str, limit: usize) -> Vec<String> {
    let tools = office_tools();
    let server = ToolServer::new()
        .retrieved_tools(limit, ToolIndex::new(&tools), tools)
        .run();
    let sent = server.tool_defs(Some(request.to_string())).await;
    sent.expect("the index always answers")
        .iter()
        .map(|definition| definition.name.to_string())
        .collect()
}

#[tokio::main]
async fn main() {
    let request = std::env::args().skip(1).collect::<Vec<_>>().join(" ");
    for name in tools_for(&request, 2).await {
        println!("{name}");
    }
}

#[tokio::test]
async fn the_model_sees_only_the_tools_that_fit() {
    assert_eq!(tools_for("email the report to Ana", 1).await, ["sendEmail"]);
    assert_eq!(
        tools_for("what is the weather in Izmir", 2).await,
        ["get_weather"]
    );
    assert!(tools_for("tell me a joke", 2).await.is_empty());
}
