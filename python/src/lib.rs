use pyo3::exceptions::{PyTypeError, PyValueError};
use pyo3::prelude::*;
use pyo3::sync::PyOnceLock;
use pyo3::types::{PyDict, PyString};
use serde_json::Value;
use std::cell::RefCell;
use toolcue_core::Field;

/// A tool that fits a request.
#[pyclass(frozen, get_all, module = "toolcue")]
struct Hit {
    name: String,
    server: String,
    score: f32,
    exact: bool,
}

impl From<&toolcue_core::Hit<'_>> for Hit {
    fn from(hit: &toolcue_core::Hit<'_>) -> Self {
        Hit {
            name: hit.name.to_string(),
            server: hit.server.to_string(),
            score: hit.score,
            exact: hit.exact,
        }
    }
}

#[pymethods]
impl Hit {
    fn __repr__(&self) -> String {
        format!(
            "Hit(name={:?}, server={:?}, score={:.2}, exact={})",
            self.name,
            self.server,
            self.score,
            if self.exact { "True" } else { "False" }
        )
    }
}

/// A tool that supplies what another tool needs.
#[pyclass(frozen, get_all, module = "toolcue")]
struct Supplier {
    name: String,
    server: String,
    param: String,
    needed_by: String,
}

impl From<&toolcue_core::Supplier<'_>> for Supplier {
    fn from(supplier: &toolcue_core::Supplier<'_>) -> Self {
        Supplier {
            name: supplier.name.to_string(),
            server: supplier.server.to_string(),
            param: supplier.param.to_string(),
            needed_by: supplier.needed_by.to_string(),
        }
    }
}

#[pymethods]
impl Supplier {
    fn __repr__(&self) -> String {
        format!(
            "Supplier(name={:?}, server={:?}, param={:?}, needed_by={:?})",
            self.name, self.server, self.param, self.needed_by
        )
    }
}

/// An in-memory index of tools.
#[pyclass(module = "toolcue")]
struct Index(toolcue_core::Index);

#[pymethods]
impl Index {
    #[new]
    fn new() -> Self {
        Index(toolcue_core::Index::new())
    }

    /// Adds one tool, a list of tools or a `tools/list` result.
    ///
    /// The tools are dictionaries in the MCP, OpenAI, Anthropic or Gemini format,
    /// or the objects of the MCP Python SDK. Returns how many tools were added.
    #[pyo3(signature = (tools, server = ""))]
    fn add(&mut self, tools: &Bound<'_, PyAny>, server: &str) -> PyResult<usize> {
        let text: String = encoder(tools.py())?.call1((tools,))?.extract()?;
        let value: Value =
            serde_json::from_str(&text).map_err(|e| PyValueError::new_err(e.to_string()))?;
        self.0
            .add_json(server, &value)
            .map_err(|e| PyValueError::new_err(e.to_string()))
    }

    /// Removes a tool. Returns whether it was there.
    #[pyo3(signature = (name, server = ""))]
    fn remove(&mut self, name: &str, server: &str) -> bool {
        self.0.remove(server, name)
    }

    /// Removes every tool of a server. Returns how many there were.
    fn remove_server(&mut self, server: &str) -> usize {
        self.0.remove_server(server)
    }

    /// The best tools for a request, best first.
    ///
    /// `allowed` is called with each candidate and returns whether it may appear.
    #[pyo3(signature = (request, limit = 5, allowed = None))]
    fn search(
        &self,
        py: Python<'_>,
        request: &str,
        limit: usize,
        allowed: Option<Py<PyAny>>,
    ) -> PyResult<Vec<Hit>> {
        let ask = Ask::new(py, allowed);
        let found = match &ask {
            None => self.0.search(request, limit),
            Some(ask) => self.0.search_where(request, limit, |hit| ask.accepts(hit)),
        };
        let hits = found.iter().map(Hit::from).collect();
        ask.map_or(Ok(()), Ask::finish).map(|()| hits)
    }

    /// The best tools for several searches at once, best first.
    ///
    /// For tasks that need more than one tool: each search says what one of them does.
    /// `searches` is a list, or one text with a search on each line, such as a model writes
    /// that was told `HOW_TO_SEARCH`.
    ///
    /// It counts how well a tool fits all of them together, and the one that it fits best.
    /// So a step that takes few words still brings its tool, and searches that are only
    /// other words for the same tool do no harm. Scores are shares of the best score,
    /// between 0 and 1. `allowed` works as in `search`.
    #[pyo3(signature = (searches, limit = 5, allowed = None))]
    fn search_all(
        &self,
        py: Python<'_>,
        searches: &Bound<'_, PyAny>,
        limit: usize,
        allowed: Option<Py<PyAny>>,
    ) -> PyResult<Vec<Hit>> {
        let searches: Vec<String> = if searches.is_instance_of::<PyString>() {
            vec![searches.extract()?]
        } else {
            searches.extract()?
        };
        let ask = Ask::new(py, allowed);
        let found = match &ask {
            None => self.0.search_all(&searches, limit),
            Some(ask) => self.0.search_all_where(&searches, limit, |hit| ask.accepts(hit)),
        };
        let hits = found.iter().map(Hit::from).collect();
        ask.map_or(Ok(()), Ask::finish).map(|()| hits)
    }

    /// Learns that this tool answered a request, for the requests to come.
    ///
    /// Later searches with some of the same words find the tool, also when its
    /// definition says none of them. Call this when a tool that the model chose did
    /// its work, and keep the pairs yourself if they are to outlast the program: what
    /// is learned lives in memory only.
    ///
    /// A tool gets the score of its definition or the score of its earlier requests,
    /// whichever is higher, and a tenth of the other. The last 50 different requests of
    /// a tool are kept, also while it is not in the index.
    ///
    /// Everyone who searches this index gets the results of what it learned. Keep one
    /// index for each user, or team, whose requests may not shape the results of others.
    ///
    /// Returns whether the request has a word to learn from.
    #[pyo3(signature = (request, name, server = ""))]
    fn learn(&mut self, request: &str, name: &str, server: &str) -> bool {
        self.0.learn(request, server, name)
    }

    /// The tools that supply what these tools need, at most `limit` of them.
    ///
    /// `send_message` needs a `channel_id`, which the user never says. `list_channels`
    /// gives it, but shares no word with the request, so no search finds it. This does,
    /// from the names and schemas alone, on the same server and up to two steps back.
    ///
    /// They list, search or read, as far as names and descriptions tell. The only others
    /// begin what is missing, such as `login` for a `session_id`.
    ///
    /// `tools` are the hits of a search, or the names of tools, and are never among the
    /// suppliers. What most of them need comes first. `allowed` works as in `search`.
    #[pyo3(signature = (tools, limit = 3, allowed = None))]
    fn suppliers(
        &self,
        py: Python<'_>,
        tools: Vec<Bound<'_, PyAny>>,
        limit: usize,
        allowed: Option<Py<PyAny>>,
    ) -> PyResult<Vec<Supplier>> {
        let places = tools
            .iter()
            .map(|tool| match tool.extract() {
                Ok(name) => Ok((String::new(), name)),
                Err(_) => Ok((
                    tool.getattr("server")?.extract()?,
                    tool.getattr("name")?.extract()?,
                )),
            })
            .collect::<PyResult<Vec<(String, String)>>>()?;
        let hits: Vec<toolcue_core::Hit<'_>> = places
            .iter()
            .map(|(server, name)| toolcue_core::Hit::named(server, name))
            .collect();
        let ask = Ask::new(py, allowed);
        let found = match &ask {
            None => self.0.suppliers(&hits, limit),
            Some(ask) => self.0.suppliers_where(&hits, limit, |hit| ask.accepts(hit)),
        };
        let suppliers = found.iter().map(Supplier::from).collect();
        ask.map_or(Ok(()), Ask::finish).map(|()| suppliers)
    }

    /// Why a tool fits a request: `(word, part of the tool, share of the score)`.
    #[pyo3(signature = (request, name, server = ""))]
    fn explain(&self, request: &str, name: &str, server: &str) -> Vec<(String, String, f32)> {
        self.0
            .explain(request, server, name)
            .into_iter()
            .map(|r| (r.word, part(r.field).to_string(), r.score))
            .collect()
    }

    fn __len__(&self) -> usize {
        self.0.len()
    }

    fn __repr__(&self) -> String {
        format!("Index({} tools)", self.0.len())
    }
}

/// The `allowed` function of a caller, and the first error it raised.
struct Ask<'py> {
    py: Python<'py>,
    allowed: Py<PyAny>,
    error: RefCell<Option<PyErr>>,
}

impl<'py> Ask<'py> {
    fn new(py: Python<'py>, allowed: Option<Py<PyAny>>) -> Option<Self> {
        Some(Ask {
            py,
            allowed: allowed?,
            error: RefCell::new(None),
        })
    }

    fn accepts(&self, hit: &toolcue_core::Hit<'_>) -> bool {
        if self.error.borrow().is_some() {
            return false;
        }
        let answer = self
            .allowed
            .call1(self.py, (Hit::from(hit),))
            .and_then(|a| a.is_truthy(self.py));
        answer.unwrap_or_else(|e| {
            self.error.replace(Some(e));
            false
        })
    }

    fn finish(self) -> PyResult<()> {
        self.error.into_inner().map_or(Ok(()), Err)
    }
}

/// The function that writes Python objects as JSON.
fn encoder(py: Python<'_>) -> PyResult<&Bound<'_, PyAny>> {
    static ENCODE: PyOnceLock<Py<PyAny>> = PyOnceLock::new();
    let encode = ENCODE.get_or_try_init(py, || {
        let options = PyDict::new(py);
        options.set_item("default", wrap_pyfunction!(plain, py)?)?;
        let json = py.import("json")?;
        let encoder = json.call_method("JSONEncoder", (), Some(&options))?;
        encoder.getattr("encode").map(Bound::unbind)
    })?;
    Ok(encode.bind(py))
}

/// Turns the objects of an SDK into dictionaries.
#[pyfunction]
fn plain<'py>(value: &Bound<'py, PyAny>) -> PyResult<Bound<'py, PyAny>> {
    if !value.hasattr("model_dump")? {
        let kind = value.get_type().name()?;
        return Err(PyTypeError::new_err(format!(
            "cannot read {kind} as a tool"
        )));
    }
    let options = PyDict::new(value.py());
    options.set_item("mode", "json")?;
    options.set_item("by_alias", true)?;
    value.call_method("model_dump", (), Some(&options))
}

fn part(field: Field) -> &'static str {
    match field {
        Field::Name => "name",
        Field::Server => "server",
        Field::Description => "description",
        Field::ParamName => "param_name",
        Field::ParamDescription => "param_description",
        Field::ParamValue => "param_value",
        Field::Request => "request",
        _ => "other",
    }
}

#[pymodule]
fn _toolcue(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add("__version__", env!("CARGO_PKG_VERSION"))?;
    module.add("HOW_TO_SEARCH", toolcue_core::HOW_TO_SEARCH)?;
    module.add_class::<Hit>()?;
    module.add_class::<Supplier>()?;
    module.add_class::<Index>()
}
