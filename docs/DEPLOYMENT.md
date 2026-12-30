# Checklist for production

What to do before other people work with it. Each point says why, and the [threat model](THREAT_MODEL.md) says more.

## For your own agent, with the library

- [ ] **Check the right at the call, not only in the search.** The filter `allowed` keeps tools out of the results. A model can still name a tool that it was never shown ([example](SECURITY_ARCHITECTURE.md#with-the-library)).
- [ ] **One index for each company** that shares nothing with the others. Within a company, one index and a filter are better: the results are as good, and it takes less memory.
- [ ] **Decide who learns from whom.** One index or `Learner` for each user, team or company, or do not call `learn` at all.
- [ ] **Search among fewer tools.** In a catalog of 25,000 tools of many vendors, every search that we tried finds the right one much less often than among 1,000 ([numbers](BENCHMARK.md#the-same-searches-in-larger-catalogs)). Leave out what this user or this task cannot need, before the search.
- [ ] **Show a small model few tools.** A model of 0.6 billion parameters did as many tasks with one or three found tools as with five or eight, and read much less ([numbers](BENCHMARK.md#whole-tasks-with-a-small-model)).
- [ ] **Limit the length of requests** that come from outside, such as to 4,000 characters. A search takes time in proportion to it.
- [ ] **Keep the index while your program runs.** To build it takes a thousand times as long as a search.
- [ ] **Share it between threads.** In Rust, many threads can search one index at the same time, and a change needs it alone (`RwLock`). In Python and JavaScript, calls take turns.
- [ ] **Many users with different tools?** The packages for agent frameworks keep an index for each list of tools: the last eight, and up to 200 while they have at most 20,000 tools together, which takes about 100 MB. Beyond that, a search has to make its index again, 3 milliseconds for 100 tools and 25 for 700. Then use the library itself, with one index for all and `allowed` for each user.
- [ ] **Measure with your own requests.** [`toolcue check`](CHECK.md) does it for one server. No public number says how well it works for your tools.
- [ ] **Say what happens when nothing fits.** A search can be empty, and it can also return five tools of which none fits. There is no score that tells these apart ([why](DESIGN.md#what-was-tried-and-left-out)).

## For the gateway

- [ ] **Name the tools that are on**, with `"enabledTools"` for each server. A tool that a server adds tomorrow is then off.
- [ ] **Make servers of strangers guests**, with `"guest": true`. Their tools then never take the place of your own in a search.
- [ ] **Lock the definitions**: `--accept` once, read the file, put it under version control, and start with `--lock`.
- [ ] **Fix the versions of the servers**, as in `npx -y @modelcontextprotocol/server-filesystem@2.6.0`, and those of `toolcue`: `uvx --python 3.13 "toolcue[mcp]==0.15.0"`. The lock sees another definition, but not another program.
- [ ] **Start local servers in a container** if you did not write them. They run with all rights of the user.
- [ ] **No keys in `servers.json`.** Write `${NAME}`, and give the variable to the gateway.
- [ ] **Protect `servers.json` and the lock** so that only an administrator can write them. Who changes the first can start any program.
- [ ] **Log the calls** with `--audit`, and send the file to a place that the user cannot change. Take care of its size: nothing deletes it.
- [ ] **Turn off what nobody needs**, after 20 to 40 sessions with a server: `--audit calls.jsonl --review` prints the `"enabledTools"` that would have been enough. Look again when the work changes ([how sure that is](BENCHMARK.md#how-long-to-log-before-you-turn-tools-off)).
- [ ] **Say how long searches are kept**, with `--keep`, or name no file for lessons.
- [ ] **Set `TOOLCUE_TOKENS_KEY`** from the key store of the system if people sign in at remote servers.
- [ ] **Let the client ask**: allow `call_reading_tool` of `--reading-tool` for good, and `call_tool` never. Only with a lock, because the servers themselves say which tools read.
- [ ] **One gateway for each user.** It has no sign-in of its own. If you need one for all, with accounts, look for a gateway that is made for that, and use the library in it for the search.

## Before each update

- [ ] Read the [changelog](../CHANGELOG.md). While the version is below 1.0, a new minor version can change the order of results.
- [ ] Try your own requests again. If you cache prompts, a changed order costs you the cache once.
- [ ] Run `--accept` and look at the difference before you put the new lock in place.

## What it cannot give you

It has no certificate, no audit by an independent firm, no support contract and one maintainer. If you need one of these, this is a reason against it, or for a copy of your own: the licence allows that.
