use pyo3::exceptions::{PyTypeError, PyValueError};
use pyo3::prelude::*;
use pyo3::types::PyDict;
use serde_json::Value;
use toolcue_core::Field;

/// A tool that fits a request.
#[pyclass(frozen, get_all, module = "toolcue")]
struct Hit {
    name: String,
    server: String,
    score: f32,
    exact: bool,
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
        let py = tools.py();
        let options = PyDict::new(py);
        options.set_item("default", wrap_pyfunction!(plain, py)?)?;
        let text: String = py
            .import("json")?
            .call_method("dumps", (tools,), Some(&options))?
            .extract()?;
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
        let mut failure = None;
        let found = match allowed {
            None => self.0.search(request, limit),
            Some(allowed) => {
                let error = std::cell::RefCell::new(None);
                let hits = self.0.search_where(request, limit, |hit| {
                    if error.borrow().is_some() {
                        return false;
                    }
                    let answer = allowed
                        .call1(py, (copy(hit),))
                        .and_then(|a| a.is_truthy(py));
                    answer.unwrap_or_else(|e| {
                        error.replace(Some(e));
                        false
                    })
                });
                failure = error.into_inner();
                hits
            }
        };
        match failure {
            Some(error) => Err(error),
            None => Ok(found.iter().map(copy).collect()),
        }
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
        _ => "other",
    }
}

fn copy(hit: &toolcue_core::Hit<'_>) -> Hit {
    Hit {
        name: hit.name.to_string(),
        server: hit.server.to_string(),
        score: hit.score,
        exact: hit.exact,
    }
}

#[pymodule]
fn _toolcue(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add("__version__", env!("CARGO_PKG_VERSION"))?;
    module.add_class::<Hit>()?;
    module.add_class::<Index>()
}
