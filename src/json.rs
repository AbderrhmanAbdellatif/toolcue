use crate::index::Index;
use crate::supply;
use crate::tool::{Param, Tool};
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::fmt;

const MAX_DEPTH: usize = 16;
const MAX_RESULT_DEPTH: usize = 8;
const MAX_RESULT_PARTS: usize = 1000;
const MAX_ALTERNATIVES: usize = 100;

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
    /// alternatives and shared definitions, and which parameters are required.
    #[must_use]
    pub fn schema(mut self, schema: &Value) -> Self {
        let mut arguments = Arguments {
            root: schema,
            top: arguments(schema),
            found: &mut self.params,
        };
        arguments.read(schema, 0);
        self
    }

    /// Adds the fields of a result that a JSON Schema describes, as the
    /// `outputSchema` of MCP does.
    ///
    /// The same as one call of [`returns`](Tool::returns) for each field.
    #[must_use]
    pub fn result_schema(mut self, schema: &Value) -> Self {
        let mut result = Fields {
            root: schema,
            path: Vec::new(),
            left: MAX_RESULT_PARTS,
            tool: &mut self,
        };
        result.read(schema, 0);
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
    let result = ["outputSchema", "output_schema"]
        .iter()
        .find_map(|key| object.get(*key));
    let tool = match schema {
        Some(schema) => tool.schema(schema),
        None => tool,
    };
    Some(match result {
        Some(result) => tool.result_schema(result),
        None => tool,
    })
}

/// The parameters that a schema describes.
struct Arguments<'a, 'p> {
    root: &'a Value,
    /// The object whose fields a call gives. All others are parts of these.
    top: &'a Value,
    found: &'p mut Vec<Param>,
}

impl<'a> Arguments<'a, '_> {
    fn read(&mut self, schema: &'a Value, depth: usize) {
        if depth > MAX_DEPTH {
            return;
        }
        let required = schema.get("required").and_then(Value::as_array);
        let required: HashSet<&str> = required
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        for (name, value) in entries(schema, "properties") {
            let mut values = Vec::new();
            allowed_values(value, &mut values, depth);
            self.found.push(Param {
                name: name.clone(),
                description: value
                    .get("description")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                required: required.contains(name.as_str()),
                fixed: !values.is_empty() || is_fixed(referred(self.root, value)),
                nested: !std::ptr::eq(schema, self.top),
                values,
            });
            self.read(value, depth + 1);
        }
        for inner in nested(schema) {
            self.read(inner, depth + 1);
        }
        for key in ["$defs", "definitions"] {
            for (name, value) in entries(schema, key) {
                let mut values = Vec::new();
                allowed_values(value, &mut values, depth);
                if !values.is_empty() {
                    self.found.push(Param {
                        name: name.clone(),
                        values,
                        nested: true,
                        ..Param::default()
                    });
                }
                self.read(value, depth + 1);
            }
        }
    }
}

/// The object whose fields a call gives: the schema itself, or the one object that it asks
/// for, as tools do that take a single Pydantic model.
fn arguments(root: &Value) -> &Value {
    let mut top = referred(root, root);
    for _ in 0..MAX_DEPTH {
        let mut fields = entries(top, "properties");
        let (Some((_, only)), None) = (fields.next(), fields.next()) else {
            break;
        };
        let only = referred(root, only);
        if entries(only, "properties").next().is_none() {
            break;
        }
        top = only;
    }
    top
}

fn entries<'a>(schema: &'a Value, key: &str) -> impl Iterator<Item = (&'a String, &'a Value)> {
    schema
        .get(key)
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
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

/// Whether a value can only be one of a few, or yes or no.
fn is_fixed(schema: &Value) -> bool {
    schema.get("enum").is_some() || schema.get("const").is_some() || is_a(schema, "boolean")
}

/// Whether a value may have this JSON type.
fn is_a(schema: &Value, kind: &str) -> bool {
    let named = match schema.get("type") {
        Some(Value::Array(kinds)) => kinds.iter().take(MAX_ALTERNATIVES).any(|k| k == kind),
        Some(one) => one == kind,
        None => false,
    };
    let alternatives = ["anyOf", "oneOf"]
        .iter()
        .filter_map(|key| schema.get(*key))
        .filter_map(Value::as_array)
        .flatten();
    named
        || alternatives
            .take(MAX_ALTERNATIVES)
            .any(|s| s.get("type").is_some_and(|t| t == kind))
}

/// The fields of a result, read for the things that they hold.
struct Fields<'a, 't> {
    root: &'a Value,
    path: Vec<&'a str>,
    /// How many parts of the schema are still read. References can point back at themselves.
    left: usize,
    tool: &'t mut Tool,
}

impl<'a> Fields<'a, '_> {
    fn read(&mut self, schema: &'a Value, depth: usize) {
        if self.left == 0 {
            return;
        }
        self.left -= 1;
        if depth > MAX_RESULT_DEPTH {
            return;
        }
        let schema = referred(self.root, schema);
        for inner in nested(schema) {
            self.read(inner, depth + 1);
        }
        for (name, value) in entries(schema, "properties") {
            if self.left == 0 {
                return;
            }
            let is_list = is_list(referred(self.root, value));
            let parents = self.path.iter().rev().copied();
            self.tool.hold(supply::held(name, is_list, parents));
            self.path.push(name);
            self.read(value, depth + 1);
            self.path.pop();
        }
    }
}

/// The shared definition that a `$ref` points at, or the schema itself.
fn referred<'a>(root: &'a Value, schema: &'a Value) -> &'a Value {
    schema
        .get("$ref")
        .and_then(Value::as_str)
        .and_then(|place| root.pointer(place.strip_prefix('#')?))
        .unwrap_or(schema)
}

fn is_list(schema: &Value) -> bool {
    schema.get("items").is_some() || is_a(schema, "array")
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
