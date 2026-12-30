# Privacy

`toolcue` sends nothing to its author or to anybody else. It has no telemetry, no account and no server. This page lists what it keeps on your computer, and how to get rid of it.

## The library

In Rust, Python and TypeScript, the index lives in memory and ends with your program. It writes no file and opens no connection. In memory it has the definitions of the tools, and of what it [learned](DESIGN.md#what-it-learns) the words of up to 50 requests for each tool and 20,000 in all, without numbers.

There is one exception, and only if you call it: `keep(file)` of the framework adapters in Python writes each learned request to a file, as the gateway does.

## What is kept, and where

| File | Who writes it | What is in it | Who can read it |
|---|---|---|---|
| `lessons.jsonl`, or the name that you give | The gateway, if you name a file, and `keep(file)` | For each call that worked: **the search of the model as it was**, the server, the name of the tool, and the day | The user \* |
| The file after `--audit` | The gateway, if you ask for it | For each search and call: the time, the server, the name of the tool, the names of the arguments that its schema has, whether it worked and how long it took. Not the search, no values and no results | The user \* |
| The file after `--lock` | The gateway with `--accept` | The definitions of all tools, as the servers give them | As you set it. It has no secrets, unless a server writes one into a definition |
| `~/.toolcue/oauth.sqlite3` | The gateway, when you sign in at a remote server | The tokens of your sign-ins, encrypted if `TOOLCUE_TOKENS_KEY` is set | The user \* |
| `~/.toolcue/learned.json` | `npx toolcue learn` | General words with which your agent looked for tools, and which calls keep failing, without values ([all rules](WRAP.md#what-it-reads-and-keeps)) | The user \* |
| `*.before-toolcue`, next to the settings of an agent | `npx toolcue doctor --fix`, after you said yes | The settings as they were before | As the settings |

\* On Linux and macOS, the file is made so that no other user can read it. A `lessons.jsonl` from before 0.15.0 keeps its rights: `chmod 600 lessons.jsonl` takes them from the others. On Windows, the rights are those of the folder.

What an MCP server or your agent keeps is their business. `toolcue` deletes none of it.

## Searches can be private

A model that looks for a tool may write "send termination letter to Anna Smith". In `lessons.jsonl` this stands as it is. So:

- Without a file name, the gateway learns in memory only, and forgets it at the end.
- With `--keep 90`, each start takes out what is older than 90 days. Lessons from before 0.15.0 have no day, and go too.
- Share the file with your team only if everybody may read everybody's searches. It is a text file with one lesson in each line, so you can read it before.
- `npx toolcue learn` is more careful, because it reads whole sessions: only words of a fixed list get through.

## Where data goes

- The gateway talks to the servers in `servers.json`, and to nobody else. A search does not leave your computer. A call goes to the server that has the tool.
- `npx toolcue check` and `doctor` start or ask the servers that you name, for their list of tools only. They call no tool.
- `npx` and `uvx` download the package from npm or PyPI, which then see your address, as for every package.
- The model provider of your agent sees what your agent sends: the searches, the definitions that a search returns, and with `wrap` also the words and hints that `learn` has found.

## How to delete it

```sh
rm lessons.jsonl calls.jsonl            # what the gateway wrote where you told it to
rm -r ~/.toolcue                        # sign-ins and what `learn` found
```

To forget only one server, delete its lines from `lessons.jsonl`: each names the server. In `learned.json`, delete its entry under `servers` and `mistakes`. In a program, `remove_server` takes the tools out of the index, but what they have learned stays for the case that the server comes back. Make a new `Index` to forget that too.
