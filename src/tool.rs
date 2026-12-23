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
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Param {
    pub(crate) name: String,
    pub(crate) description: String,
    pub(crate) values: Vec<String>,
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
            values: Vec::new(),
        });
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
        }
        self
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
