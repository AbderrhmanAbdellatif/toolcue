use crate::supply;

/// How many things are kept that a result holds. The largest of 20,000 real tools has 33.
const MOST_THINGS: usize = 1000;

/// A tool to put in an [`Index`](crate::Index).
///
/// Only the name is required. Every other part makes the tool easier to find.
///
/// ```
/// use toolcue::Tool;
///
/// let tool = Tool::new("get_weather")
///     .server("weather")
///     .title("Weather forecast")
///     .description("Get the forecast for a city.")
///     .param("city", "City name")
///     .param("unit", "Temperature unit")
///     .values(["celsius", "fahrenheit"]);
/// assert_eq!(tool.name(), "get_weather");
/// ```
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Tool {
    pub(crate) name: String,
    pub(crate) server: String,
    pub(crate) title: String,
    pub(crate) description: String,
    pub(crate) params: Vec<Param>,
    /// The things whose ids or lists its result holds, sorted.
    pub(crate) holds: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Param {
    pub(crate) name: String,
    pub(crate) description: String,
    pub(crate) values: Vec<String>,
    pub(crate) required: bool,
    /// A choice between fixed values, or yes and no.
    pub(crate) fixed: bool,
    /// Part of another parameter.
    pub(crate) nested: bool,
}

impl Tool {
    /// A tool with this name and nothing else.
    pub fn new(name: impl Into<String>) -> Self {
        Tool {
            name: name.into(),
            ..Tool::default()
        }
    }

    /// Sets the server, namespace or plugin the tool belongs to.
    ///
    /// Two tools may share a name when their servers differ.
    #[must_use]
    pub fn server(mut self, server: impl Into<String>) -> Self {
        self.server = server.into();
        self
    }

    /// Sets the title shown to people, when it differs from the name.
    #[must_use]
    pub fn title(mut self, title: impl Into<String>) -> Self {
        self.title = title.into();
        self
    }

    /// Sets the description of what the tool does.
    #[must_use]
    pub fn description(mut self, description: impl Into<String>) -> Self {
        self.description = description.into();
        self
    }

    /// Adds a parameter. The description may be empty.
    #[must_use]
    pub fn param(mut self, name: impl Into<String>, description: impl Into<String>) -> Self {
        self.params.push(Param {
            name: name.into(),
            description: description.into(),
            ..Param::default()
        });
        self
    }

    /// Marks the last added parameter as one that every call must give.
    ///
    /// [`Index::suppliers`](crate::Index::suppliers) looks for tools that supply
    /// it. Does nothing when the tool has no parameter yet.
    #[must_use]
    pub fn required(mut self) -> Self {
        if let Some(param) = self.params.last_mut() {
            param.required = true;
        }
        self
    }

    /// Adds the values that the last added parameter accepts.
    ///
    /// Does nothing when the tool has no parameter yet.
    #[must_use]
    pub fn values<I>(mut self, values: I) -> Self
    where
        I: IntoIterator,
        I::Item: Into<String>,
    {
        if let Some(param) = self.params.last_mut() {
            param.values.extend(values.into_iter().map(Into::into));
            param.fixed = true;
        }
        self
    }

    /// Adds a field of the result, such as `channels[].id`.
    ///
    /// A dot leads into an object and `[]` marks a list. Results are not
    /// searched. They tell [`Index::suppliers`](crate::Index::suppliers) which
    /// ids a call of this tool gives.
    #[must_use]
    pub fn returns(mut self, field: impl AsRef<str>) -> Self {
        let mut parts = field.as_ref().rsplit('.');
        let name = parts.next().unwrap_or_default();
        self.hold(supply::held(name, name.ends_with("[]"), parts));
        self
    }

    pub(crate) fn hold(&mut self, things: Vec<String>) {
        for thing in things {
            if let Err(at) = self.holds.binary_search(&thing) {
                if self.holds.len() < MOST_THINGS {
                    self.holds.insert(at, thing);
                }
            }
        }
    }

    /// The name of the tool.
    #[must_use]
    pub fn name(&self) -> &str {
        &self.name
    }

    /// The server of the tool, or an empty string.
    #[must_use]
    pub fn server_name(&self) -> &str {
        &self.server
    }
}
