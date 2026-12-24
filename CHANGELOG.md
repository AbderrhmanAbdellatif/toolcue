# Changelog

This project follows [Semantic Versioning](https://semver.org). While it is below 1.0, a change of ranking or of the minimum Rust version comes with a new minor version.

## 0.2.1

- LangChain: `toolcue.langchain.ToolcueToolRetriever` for `ToolSearchMiddleware(retriever=...)`. Install `toolcue[langchain]`.
- Pydantic AI and FastMCP: a tool whose schema has a value that JSON does not know, such as a default of infinity, no longer stops every search.
- Benchmark: LangChain's own search in the comparison.

## 0.2.0

- Pydantic AI: `toolcue.pydantic_ai.search` for `ToolSearch(strategy=...)`. Install `toolcue[pydantic-ai]`.
- FastMCP: `toolcue.fastmcp.ToolcueSearchTransform`. Install `toolcue[fastmcp]`.
- Arabic: words lose their articles and endings, and a verb in the request finds the noun in the description. This changes the ranking of text in Arabic script and of nothing else.
- Benchmark: Chinese and Arabic data, and a comparison with the search of both frameworks.

## 0.1.0

First release.

- `Index`: add, replace, remove, search, search with a filter, explain.
- Reads MCP, OpenAI, Anthropic and Gemini tool definitions (`json` feature).
- Python package.
- Examples: an MCP gateway that shows many servers as two tools, and a rig agent that picks its tools by keyword.
