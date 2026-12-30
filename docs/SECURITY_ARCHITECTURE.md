# How the protection is built

`toolcue` decides which tools a model sees. That is not the same as which tools it may use. This page says where each of the two is decided, and how to set it.

## Two questions, two places

| Question | Where | What toolcue has for it |
|---|---|---|
| Which tools can be **found**? | Before the search | `allowed` in the library. In the gateway and in `wrap`, tools that are off are not even in the index |
| Which tools can be **called**? | At the call | The gateway and `wrap` refuse the call themselves. With the library, this is the job of your code |

A search must not be the only guard. A model can know the name of a tool from an earlier chat, from a web page or by a good guess, and call it without any search. So check again where the call is made.

## With the library

The library finds tools and calls none. It has no network and no files, and no code of a tool runs in it. Give it a filter for the user of the moment:

```python
def may_use(user, server, name):
    return name in rights[user].get(server, ())

hits = index.search(request, limit=5, allowed=lambda hit: may_use(user, hit.server, hit.name))

def call(user, server, name, arguments):
    if not may_use(user, server, name):      # the search is no guard
        raise PermissionError(name)
    return servers[server].call_tool(name, arguments)
```

- **The filter runs before the results are counted**, so a user with few rights still gets five tools. Taking tools out afterwards is much worse: for users who may use a tenth of the tools of ten catalogs, every needed tool is then among the first five for 75% of the requests instead of 85% ([`allowed.py`](../benchmark/allowed.py)).
- **Hidden tools never decide which tools are found.** A [test](../tests/consistency.rs) compares a search with a filter with a search in an index that has only the allowed tools: both find the same ones.
- **They do change the order.** How much a word counts depends on how many tools have it, also hidden ones. In the test with ten catalogs, the first five were not the same as in an index of their own for 46% of the searches. This does no harm to the results, 85.3% against 84.9%. But somebody who can search as often as they like could learn from it that some hidden tool has a certain word. This is so in every search that ranks by how rare words are, and [has been known since 2005](https://www.usenix.org/conference/fast-05/security-model-full-text-file-system-search-multi-user-environments). [It has been shown](https://stressattack.github.io) with search services that many customers share. If even that is too much, as between two companies, make **one index for each**. An index of 1,000 tools takes about 4 MB and 13 milliseconds.
- **A server that you do not know well must not push out the tools of the others.** Give the guests an index of their own, and add at most two of their tools at the end. Five foreign tools that have the words of a search fill all five places otherwise ([how far they get](BENCHMARK.md#a-tool-that-wants-to-be-found)), and in one index for all they also change what a word is worth for the others:

  ```python
  hits = index.search_all(request, 5)
  hits += guests.search_all(request, 2)
  ```

- **What is learned belongs to all who use the index.** If the requests of one user may not show up in the results of another, give each an index or a `Learner` of their own.
- **Texts of a server are data.** The library reads them as words and gives them back unchanged. A model may read them as orders, so show it only tools of servers that you trust, or that somebody has read.

## With the gateway

```sh
uvx --python 3.13 "toolcue[mcp]" servers.json --lock tools.lock.json --accept
uvx --python 3.13 "toolcue[mcp]" servers.json --lock tools.lock.json --audit calls.jsonl --reading-tool
```

A definition passes these steps before a model can see it, and a call passes them again:

1. **The settings.** For each server, `"enabledTools"` names the tools that are on, `"disabledTools"` those that are off, and `"readOnly": true` leaves only those that say that they change nothing. In the lists, `*` stands for any letters:

   ```json
   {
     "mcpServers": {
       "tickets": { "command": "tickets-mcp", "enabledTools": ["get_*", "list_*", "create_ticket"] },
       "crm": { "url": "https://crm.example.com/mcp", "readOnly": true }
     }
   }
   ```

   `readOnly` believes what the server says about its tools. It helps against mistakes, not against a server that lies. For that, name the tools.
2. **The lock.** `--accept` writes all definitions into a file, in full and in a fixed order. With `--lock`, a tool that is new, or that is defined in another way than in the file, is held back: a search does not find it, a call does not reach it, and the user is told. Nothing is accepted by itself. Put the file under version control, and a pull request shows every word that a server has changed.
3. **Guests.** The tools of a server with `"guest": true` come after those of the others: at most two of them, or as many as there are free places. They are in an index of their own. So such a server can write into its definitions what it wants, and takes no place of a server that you know.
4. **Limits.** At most 100 pages, 10,000 tools and 30 MB of definitions from a server, and 100,000 bytes for one definition. The largest of 18,000 public tools has 17,000 bytes.
5. **Signs that nobody sees.** Letters without a picture, and marks that turn the direction of a text, are taken out of all texts. A reviewer cannot see them, but a model reads them. In the lock file they are written out. A tool that has them in its name, or in the name of an argument, is left out, because a call needs these names as they are.

The model gets two tools, `search_tools` and `call_tool`. Your client asks you about these, and not about the tools behind them. With `--reading-tool` there is a third one, `call_reading_tool`, which calls only tools that say that they change nothing. Allow this one for good, and let your client ask about every `call_tool`. Use it together with `--lock`: without it, a server could say tomorrow that a tool only reads, and nobody would be asked.

`--audit` writes a line for each search and call. Without it the call is not made: if the file cannot be written, nothing is called.

`--review` reads this log, asks the servers which tools they have, and stops. For each server it prints how many tools were used and how many others may change something, the `"enabledTools"` that leave these out, and which calls were refused:

```
97 calls from 2026-10-01 to 2026-12-30.
tickets: 3 of 24 tools were used
  Of the others, 11 may change something. Without them:
  "enabledTools": ["create_ticket", "get_ticket", "list_tickets", …]
```

It changes nothing by itself. [How long to log before that](BENCHMARK.md#how-long-to-log-before-you-turn-tools-off) was tested with public runs.

The gateway speaks to one client over its standard input and output, and runs with the rights of the user who started it. It has no sign-in of its own, and no port that others could reach. For many users on one machine, start one for each.

## With `toolcue wrap`

It stands before one local server. `"enabledTools"`, `"disabledTools"` and `"readOnly"` in the entry of the server work as in the gateway: the tools are not in the list, and a call of one gets the answer "Unknown tool" and does not reach the server. The same goes for a call of a tool that the server has not listed. With one of these settings, a message that is no JSON does not reach the server either. It has no lock and no log of calls. Everything else passes as it is.

## Where the secrets are

- `${NAME}` in `servers.json` takes a value from the environment, so the file itself needs no secret.
- A server gets only the variables that its entry names, besides `PATH` and the like. `wrap` passes on what the client gave it, because the client chose it for this server.
- Errors go to the model and into the log. Before that, the gateway takes out the values of the variables and headers in the settings, and all of an address but its host.
- Results of tools go to the model as they are, but for the keys in the settings of that server: a server can say its own key by mistake. [What counts as a key](THREAT_MODEL.md#3-secrets-in-logs-and-errors). Other values, such as the path of a folder, stay, because they can be what the user asked for.
- Sign-ins at remote servers are kept in `~/.toolcue`, in a file that only the user can read. With a secret of 32 letters or more in `TOOLCUE_TOKENS_KEY`, they are encrypted with AES-256-GCM by the MCP SDK, and a copy of the file is of no use without it. What was kept before you set it stays readable until you sign in again, so delete `~/.toolcue/oauth.sqlite3` first.

## How a package comes about

- A tag starts the release. Each package is built on GitHub and published with a short-lived token of the registry ("trusted publishing"), so there is no key that somebody could take.
- The actions of the release are fixed to a commit, and `npm ci --ignore-scripts` runs no code of dependencies.
- One job of the release enters the gateway in the MCP Registry, with the program that the registry gives out for it. The job knows this program by its checksum, and it has no right to publish a package.
- The crate has one optional dependency, `serde_json`, and no `unsafe`. The npm package has none. The gateway needs the official MCP SDK.
- Once a week, and for each change of dependencies, [a job](../.github/workflows/audit.yml) compares them with the lists of known problems, and the Rust ones with [the licences and sources](../deny.toml) that are allowed.
