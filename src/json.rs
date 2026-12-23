use crate::index::Index;
use crate::tool::{Param, Tool};
use serde_json::{Map, Value};
use std::fmt;

const MAX_DEPTH: usize = 16;

/// Why a JSON value could not be read as tools.
#[derive(Clone, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum JsonError {
    /// The value is neither a tool nor a list of tools.
    NotATool,
    /// The tool at this position has no name.
    NoName(usize),
}

impl fmt::Display for JsonError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            JsonError::NotATool => write!(f, "expected a tool or a list of tools"),
            JsonError::NoName(at) => write!(f, "the tool at position {at} has no name"),
        }
    }
}

impl std::error::Error for JsonError {}

impl Index {
    /// Adds the tools of one server, as MCP and the model APIs describe them.
    ///
    /// Accepts one tool, a list of tools, or an object with a `tools` list, such
    /// as the result of MCP `tools/list`. Each tool may be in the MCP, OpenAI,
    /// Anthropic or Gemini format. An empty `server` means none.
    ///
    /// Returns how many tools were added.
    ///
    /// # Errors
    ///
    /// When the value holds something that is not a tool, or a tool without a
    /// name. Nothing is added then.
    ///
    /// ```
    /// use serde_json::json;
    /// use toolcue::Index;
    ///
    /// let mut index = Index::new();
    /// let added = index.add_json("github", &json!({
    ///     "tools": [{
    ///         "name": "list_issues",
    ///         "description": "List the issues of a repository.",
    ///         "inputSchema": {
    ///             "type": "object",
    ///             "properties": {
    ///                 "state": { "type": "string", "enum": ["open", "closed"] }
    ///             }
    ///         }
    ///     }]
    /// }))?;
    /// assert_eq!(added, 1);
    /// assert_eq!(index.search("closed issues", 1)[0].name, "list_issues");
    /// # Ok::<(), toolcue::JsonError>(())
    /// ```
    pub fn add_json(&mut self, server: &str, tools: &Value) -> Result<usize, JsonError> {
        let mut found = Vec::new();
        collect(server, tools, &mut found, 0)?;
        let count = found.len();
        self.extend(found);
        Ok(count)
    }
}

impl Tool {
    /// Adds the parameters of a JSON Schema object.
    ///
    /// Reads names, descriptions and allowed values, also of nested objects,
    /// alternatives and shared definitions.
    #[must_use]
    pub fn schema(mut self, schema: &Value) -> Self {
        properties(schema, &mut self.params, 0);
        self
    }
}

fn collect(
    server: &str,
    value: &Value,
    found: &mut Vec<Tool>,
    depth: usize,
) -> Result<(), JsonError> {
    if depth > MAX_DEPTH {
        return Err(JsonError::NotATool);
    }
    if let Some(list) = value.as_array() {
        return list
            .iter()
            .try_for_each(|v| collect(server, v, found, depth + 1));
    }
    let object = value.as_object().ok_or(JsonError::NotATool)?;
    let text = |key: &str| object.get(key).and_then(Value::as_str);
    let group = ["tools", "functionDeclarations", "function_declarations"]
        .iter()
        .find_map(|key| object.get(*key));
    if let Some(tools) = group {
        let inner = text("name").filter(|_| text("type") == Some("namespace"));
        return collect(inner.unwrap_or(server), tools, found, depth + 1);
    }
    for key in ["result", "function"] {
        if let Some(inner @ Value::Object(_)) = object.get(key) {
            return collect(server, inner, found, depth + 1);
        }
    }
    found.push(tool(server, object).ok_or(JsonError::NoName(found.len()))?);
    Ok(())
}

fn tool(server: &str, object: &Map<String, Value>) -> Option<Tool> {
    let text = |key: &str| object.get(key).and_then(Value::as_str);
    let name = text("name").filter(|n| !n.is_empty())?;
    let noted = object
        .get("annotations")
        .and_then(|a| a.get("title"))
        .and_then(Value::as_str);
    let tool = Tool::new(name)
        .server(server)
        .title(text("title").or(noted).unwrap_or_default())
        .description(text("description").unwrap_or_default());
    let schema = [
        "inputSchema",
        "input_schema",
        "parameters",
        "parametersJsonSchema",
    ]
    .iter()
    .find_map(|key| object.get(*key));
    Some(match schema {
        Some(schema) => tool.schema(schema),
        None => tool,
    })
}

fn properties(schema: &Value, params: &mut Vec<Param>, depth: usize) {
    if depth > MAX_DEPTH {
        return;
    }
    if let Some(map) = schema.get("properties").and_then(Value::as_object) {
        for (name, value) in map {
            let mut values = Vec::new();
            allowed_values(value, &mut values, depth);
            params.push(Param {
                name: name.clone(),
                description: value
                    .get("description")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                values,
            });
            properties(value, params, depth + 1);
        }
    }
    for inner in nested(schema) {
        properties(inner, params, depth + 1);
    }
    for key in ["$defs", "definitions"] {
        if let Some(map) = schema.get(key).and_then(Value::as_object) {
            for (name, value) in map {
                let mut values = Vec::new();
                allowed_values(value, &mut values, depth);
                if !values.is_empty() {
                    params.push(Param {
                        name: name.clone(),
                        description: String::new(),
                        values,
                    });
                }
                properties(value, params, depth + 1);
            }
        }
    }
}

fn allowed_values(schema: &Value, values: &mut Vec<String>, depth: usize) {
    if depth > MAX_DEPTH {
        return;
    }
    if let Some(list) = schema.get("enum").and_then(Value::as_array) {
        values.extend(list.iter().filter_map(Value::as_str).map(str::to_string));
    }
    if let Some(value) = schema.get("const").and_then(Value::as_str) {
        values.push(value.to_string());
    }
    for inner in nested(schema) {
        allowed_values(inner, values, depth + 1);
    }
}

fn nested(schema: &Value) -> impl Iterator<Item = &Value> {
    let lists = ["anyOf", "oneOf", "allOf", "prefixItems"]
        .into_iter()
        .filter_map(|key| schema.get(key))
        .filter_map(Value::as_array)
        .flatten();
    let single = ["items", "additionalProperties"]
        .into_iter()
        .filter_map(|key| schema.get(key));
    lists.chain(single)
}
