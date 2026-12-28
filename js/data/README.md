`searches` holds what agents search for to find the tools of popular servers. The build copies it from [`python/toolcue/searches`](https://github.com/AbderrhmanAbdellatif/toolcue/tree/main/python/toolcue/searches).

`words.txt` holds the words that `toolcue learn` may keep from the past sessions of agents. They are general words of many tools, tasks and trades. Names of people, companies and places are not on it, and must not be.

`servers.json` holds the names, descriptions and parameters of 525 tools of 69 public MCP servers. `toolcue check` puts them around the tools that it checks, because an agent has tools of other servers too.

They come from [LiveMCPBench](https://github.com/icip-cas/LiveMCPBench/tree/36a51a1065dda49c1e503b87edf33a1e0b331a74) (Apache-2.0, see `LICENSE-APACHE`). Everything that no tool search reads was taken out of the schemas. [`benchmark/servers.py`](https://github.com/AbderrhmanAbdellatif/toolcue/blob/main/benchmark/servers.py) makes the file.
