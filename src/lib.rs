//! Tool search for AI agents.
//!
//! An agent with hundreds of tools cannot send every definition to the model on
//! every turn. `toolcue` keeps the tools in a small in-memory index and returns
//! the few that fit a request. It runs in microseconds, needs no model, no
//! network and no `unsafe`, and always gives the same answer for the same tools.
//!
//! ```
//! use toolcue::{Index, Tool};
//!
//! let mut index = Index::new();
//! index.add(
//!     Tool::new("create_event")
//!         .server("calendar")
//!         .description("Add an event to the calendar.")
//!         .param("start_time", "When the event starts"),
//! );
//! index.add(
//!     Tool::new("createPullRequest")
//!         .server("github")
//!         .description("Open a pull request."),
//! );
//!
//! let hits = index.search("open a pull request for my branch", 5);
//! assert_eq!(hits[0].name, "createPullRequest");
//! ```
//!
//! # What it does that plain BM25 does not
//!
//! * **Reads names.** `mcp__github__createPullRequest` matches "create pull
//!   request", "pull request" and the full name.
//! * **Finds a tool by its exact name first**, with or without its server.
//! * **Knows the parts of a tool.** Name, server, description, parameter names,
//!   parameter descriptions and allowed values are separate, weighted fields.
//! * **Covers every part of a request.** Tools that repeat what earlier results
//!   already cover are held back, so a request with two steps gets a tool for each.
//! * **Lets the model do the understanding.** Told [how to search](HOW_TO_SEARCH), it
//!   writes a line for each tool, and [`Index::search_all`] finds them together.
//! * **Knows what the found tools need.** [`Index::suppliers`] brings
//!   `list_channels` with `send_message`, because it gives the `channel_id`.
//! * **Learns from use.** After [`Index::learn`], later requests with some of the
//!   same words find the tool that answered this one, in any language.
//! * **Is deterministic.** The order of insertion never changes the result, which
//!   keeps prompt caches valid.
//!
//! # Features
//!
//! * `json` (default): read tools from MCP, OpenAI, Anthropic and Gemini JSON
//!   with [`Index::add_json`]. Adds `serde_json`. Without it the crate has no
//!   dependencies.

#![forbid(unsafe_code)]
#![warn(missing_docs)]
#![cfg_attr(docsrs, feature(doc_cfg))]

mod index;
#[cfg(feature = "json")]
mod json;
mod supply;
mod text;
mod tool;

pub use index::{Field, Hit, Index, Reason, Supplier, Weights, HOW_TO_SEARCH};
#[cfg(feature = "json")]
pub use json::JsonError;
pub use tool::Tool;

#[cfg(all(doctest, feature = "json"))]
#[doc = include_str!("../README.md")]
struct Readme;
