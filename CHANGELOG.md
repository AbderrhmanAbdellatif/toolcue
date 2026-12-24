# Changelog

This project follows [Semantic Versioning](https://semver.org). While it is below 1.0, a change of ranking or of the minimum Rust version comes with a new minor version.

## 0.2.4

- Pi: an extension that takes the place of `tool_search`. Install it with `pi install npm:toolcue`.
- LiveKit Agents: `toolcue.livekit.ToolcueSearchStrategy` for `ToolSearchToolset(search_strategy=...)`. Install `toolcue[livekit]`.
- Benchmark: the searches of Pi and of LiveKit Agents, and how much a search adds to the context of Pi.
- Every release now also appears on GitHub with its part of this file.

The ranking is unchanged.

## 0.2.3

- Fixed in all three packages: a request with one very long word, such as a DNA sequence, could block the search for minutes. 128,000 letters took about 2 seconds in Rust and Python, and 32,000 took about 10 seconds in JavaScript. Now both take less than 0.02 seconds.
- Strands Agents: `searchStrategy` of `toolcue/strands` for `Offload.defer(..., { searchStrategy })`.
- Claude API: examples with the tool runner of the Anthropic SDK, in the READMEs of the npm and the Python package.
- Benchmark: the search of Strands Agents.

The ranking is unchanged.

## 0.2.2

- JavaScript: the npm package `toolcue`, the same ranking in TypeScript and without dependencies.
- AI SDK: `search` of `toolcue/ai` for `toolSearch({ search })`.
- README: the comparison with zeroclaw, rig and Codex also without filler words. zeroclaw and rig ask the model for keywords, and whole sentences alone made them look worse than they are.
- Benchmark: the searches of the AI SDK and of Mastra.

The Rust crate and the Python package are unchanged.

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
