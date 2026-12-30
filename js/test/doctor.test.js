import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { VERSION } from "../dist/check/client.js";
import { confirm, question } from "../dist/check/doctor.js";
import { jsonc, tomlServer } from "../dist/check/edit.js";
import { AGENTS, find } from "../dist/check/hosts.js";

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const CLI = here("../dist/check/cli.js");
const FAKE = here("../fixtures/server.js");
const NODE = process.execPath;
const WINDOWS = process.platform === "win32";
const DOCS = `https://github.com/AbderrhmanAbdellatif/toolcue/blob/v${VERSION}/docs`;
const root = mkdtempSync(join(tmpdir(), "toolcue-doctor-"));
after(() => rmSync(root, { recursive: true }));

/** `codex` and `npx` for the tests: they are scripts, so that nothing comes from the network. */
const BIN = join(root, "bin");
mkdirSync(BIN);
function script(name, code) {
  const file = join(BIN, `${name}.mjs`);
  writeFileSync(file, code);
  if (WINDOWS) writeFileSync(join(BIN, `${name}.cmd`), `@"${NODE}" "${file}" %*\r\n`);
  else {
    writeFileSync(join(BIN, name), `#!/bin/sh\nexec "${NODE}" "${file}" "$@"\n`);
    chmodSync(join(BIN, name), 0o755);
  }
}
script(
  "npx",
  `import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const [, name, ...rest] = process.argv.slice(2);
if (!/^toolcue@[\\d.]+$/.test(name)) process.exit(9);
// An old version does not know what was learned.
if (name !== ${JSON.stringify(`toolcue@${VERSION}`)}) process.env.TOOLCUE_HOME = "none";
if (process.env.NPX_FAILS) { console.error("npm ERR! code ENOTFOUND"); process.exit(1); }
if (process.env.NPX_CWD) writeFileSync(process.env.NPX_CWD, process.cwd());
if (process.env.NPX_EDITS) {
  const file = process.env.NPX_EDITS;
  writeFileSync(file, readFileSync(file, "utf8").replace('"git"\\n', '"plain"\\n'));
}
const { status } = spawnSync(process.execPath, [${JSON.stringify(CLI)}, ...rest], { stdio: "inherit" });
process.exit(status ?? 1);
`,
);
/** Reads the few forms of TOML that the tests write, as Codex would. */
script(
  "codex",
  `import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
const [, action, name] = process.argv.slice(2);
const file = join(process.env.CODEX_HOME ?? join(process.env.HOME ?? process.env.USERPROFILE, ".codex"), "config.toml");
let text = "";
try { text = readFileSync(file, "utf8"); } catch {}
if (text.includes("BROKEN")) {
  console.error("Error: cannot load\\n    0: " + file + ":3:7: missing comma\\n    3 | " + text);
  process.exit(1);
}
if (process.env.CODEX_GROWS && action === "list") {
  const mark = "# mark " + Math.random();
  appendFileSync(file, mark + "\\n");
  appendFileSync(process.env.CODEX_GROWS, mark + "\\n");
}
const servers = [];
let table;
for (const line of text.split("\\n")) {
  const header = line.match(/^\\[mcp_servers\\.([\\w-]+)\\]/);
  if (header) servers.push((table = { name: header[1], values: {} }));
  else if (line.startsWith("[")) table = undefined;
  const [, key, value] = line.match(/^(\\w+) = (.*?)(?: #.*)?$/) ?? [];
  if (table && key) table.values[key] = key === "env" ? { K: "codex-secret-value" } : JSON.parse(value);
}
const json = ({ name, values }) => ({ name, enabled: values.enabled !== false,
  transport: { type: "stdio", command: values.command, args: values.args ?? [], env: values.env ?? null, env_vars: [], cwd: null },
  ...(action === "get" && { enabled_tools: null, disabled_tools: values.disabled_tools ?? null }) });
console.log(JSON.stringify(action === "get" ? json(servers.find((one) => one.name === name)) : servers.map(json)));
`,
);

/** `claude plugin list --json`, which says what the test put into `plugins.json` of the home. */
script(
  "claude",
  `import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
if (process.argv.slice(2).join(" ") !== "plugin list --json") process.exit(9);
const home = process.env.HOME ?? process.env.USERPROFILE;
const seen = [process.cwd(), process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, process.env.NoDefaultCurrentDirectoryInExePath];
writeFileSync(join(home, "claude-ran"), JSON.stringify(seen));
try { process.stdout.write(readFileSync(join(home, "plugins.json"), "utf8")); }
catch { console.error("boom " + process.env.TOOLCUE_A); process.exit(1); }
`,
);

let made = 0;
/** An invented home folder and a folder for a project. */
function place(files) {
  const home = join(root, `home${++made}`);
  const cwd = join(root, `project${made}`);
  mkdirSync(home, { recursive: true });
  mkdirSync(join(cwd, ".git"), { recursive: true });
  const env = {
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, "AppData"),
    PATH: [BIN, WINDOWS ? join(process.env.SystemRoot, "System32") : "/bin"].join(delimiter),
    TOOLCUE_A: "from-the-shell",
    PWD: cwd,
    ...Object.fromEntries(
      ["SystemRoot", "ComSpec", "PATHEXT", "TEMP", "TMP"].flatMap((name) =>
        process.env[name] === undefined ? [] : [[name, process.env[name]]],
      ),
    ),
  };
  const where = { home, cwd, env, platform: process.platform };
  const data = userData(where);
  for (const [name, content] of Object.entries(files({ home, cwd, data }))) {
    mkdirSync(dirname(name), { recursive: true });
    writeFileSync(name, typeof content === "string" ? content : JSON.stringify(content, null, 2));
  }
  return where;
}

/** Where programs keep their settings, on each system. */
function userData({ home, platform }) {
  if (platform === "win32") return join(home, "AppData");
  if (platform === "darwin") return join(home, "Library", "Application Support");
  return join(home, ".config");
}

const git = { command: NODE, args: [FAKE, "git"] };
const run = (where, ...args) => runWith(where, {}, ...args);
const runWith = (where, more, ...args) => {
  const { stdout, stderr, status } = spawnSync(NODE, [CLI, "doctor", ...args], {
    cwd: where.cwd,
    env: { ...where.env, ...more },
    encoding: "utf8",
    input: "",
    timeout: 60_000,
  });
  return { out: stdout + stderr, status };
};

/** One server for each agent, in the file that the agent reads. */
const everyAgent = ({ home, data }) => ({
  [join(home, ".codex", "config.toml")]:
    `[mcp_servers.git]\ncommand = ${JSON.stringify(NODE)}\nargs = ${JSON.stringify(git.args)}\n`,
  [join(home, ".claude.json")]: { mcpServers: { git } },
  [join(data, "Claude", "claude_desktop_config.json")]: { mcpServers: { git } },
  [join(home, ".cursor", "mcp.json")]: { mcpServers: { git } },
  [join(data, "Code", "User", "mcp.json")]: { servers: { git } },
  [join(home, ".config", "opencode", "opencode.json")]: {
    mcp: { git: { type: "local", command: [NODE, ...git.args] } },
  },
  [join(home, ".pi", "agent", "mcp.json")]: { mcpServers: { git } },
});

test("each agent has the same server in its own file", async () => {
  const where = place(everyAgent);
  for (const id of AGENTS) {
    const { entries, errors, present } = await find(id, where);
    assert.deepEqual([present, errors], [true, []], id);
    assert.deepEqual(
      entries.map(({ name, server }) => [name, server.command, server.args]),
      [["git", NODE, git.args]],
      id,
    );
  }
});

test("each agent fills in its own variables, and leaves out what is off", async () => {
  const server = (text) => ({ command: "node", env: { A: text } });
  const where = place(({ home, cwd, data }) => ({
    [join(home, ".claude.json")]: {
      mcpServers: {
        a: server("${TOOLCUE_A} ${TOOLCUE_B:-else}"),
        off: server("x"),
        both: server("user"),
      },
      projects: {
        [cwd]: { mcpServers: { both: server("local") }, disabledMcpServers: ["off"] },
      },
    },
    [join(cwd, ".mcp.json")]: { mcpServers: { both: server("project"), mine: server("p") } },
    [join(data, "Claude", "claude_desktop_config.json")]: { mcpServers: { a: server("${x}") } },
    [join(home, ".cursor", "mcp.json")]: {
      mcpServers: { a: server("${env:TOOLCUE_A} ${userHome} ${workspaceFolder}") },
    },
    [join(data, "Code", "User", "mcp.json")]: `{
      // comments and a last comma are fine here
      "servers": { "a": { "command": "node", "env": { "A": "\${env:TOOLCUE_A}" } },
        "asks": { "command": "node", "env": { "K": "\${input:key}" } }, },
    }`,
    [join(home, ".copilot", "mcp-config.json")]: {
      mcpServers: { few: { command: "node", tools: ["git_log"] } },
    },
    [join(home, ".config", "opencode", "opencode.json")]: {
      mcp: {
        a: { type: "local", command: ["node", "s.js"], environment: { A: "{env:TOOLCUE_A}" } },
        off: { type: "local", command: ["node"], enabled: false },
        shown: { type: "local", command: ["node"], codemode: false },
      },
    },
    [join(cwd, "opencode.jsonc")]: {
      mcp: { servers: { new: { type: "local", command: ["node"] } } },
    },
    [join(home, ".pi", "agent", "mcp.json")]: {
      mcpServers: {
        a: { command: "node", env: { A: "${TOOLCUE_A}" }, toolExposure: { "git_l*": "direct" } },
        ran: { command: "node", env: { A: "!echo key" } },
        off: { command: "node", enabled: false },
      },
    },
  }));
  const read = async (id) =>
    Object.fromEntries((await find(id, where)).entries.map((entry) => [entry.name, entry]));

  const claude = await read("claude-code");
  assert.deepEqual(Object.keys(claude).sort(), ["a", "both", "mine"]);
  assert.equal(claude.a.server.env.A, "from-the-shell else");
  // Claude Code gives its servers all variables. The nearest definition wins.
  assert.equal(claude.a.server.env.TOOLCUE_A, "from-the-shell");
  assert.deepEqual([claude.both.server.env.A, claude.both.project], ["local", false]);
  assert.equal(claude.mine.project, true);

  const desktop = await read("claude-desktop");
  assert.deepEqual(desktop.a.server.env, { A: "${x}" });

  const cursor = await read("cursor");
  assert.equal(cursor.a.server.env.A, `from-the-shell ${where.home} ${where.cwd}`);

  const code = await read("vscode");
  assert.equal(code.a.server.env.A, "from-the-shell");
  assert.match(code.asks.skip, /asks you for a value/);
  assert.deepEqual([code.few.use("git_log"), code.few.use("git_add")], ["search", "hidden"]);

  const open = await read("opencode");
  assert.deepEqual(Object.keys(open).sort(), ["a", "new", "shown"]);
  assert.deepEqual([open.a.server.command, open.a.server.args], ["node", ["s.js"]]);
  assert.equal(open.a.server.env.A, "from-the-shell");
  assert.equal(open.shown.use("git_log"), "direct");
  assert.equal(open.new.project, true);

  const pi = await read("pi");
  assert.deepEqual(Object.keys(pi).sort(), ["a", "ran"]);
  assert.deepEqual([pi.a.use("git_log"), pi.a.use("git_add")], ["direct", "search"]);
  assert.match(pi.ran.skip, /command/);
});

test("it says per agent what its search misses, and prints no secret", () => {
  const secret = "s3cr3t-value-0042";
  const where = place(({ home, data }) => ({
    ...everyAgent({ home, data }),
    [join(home, ".codex", "config.toml")]: `[mcp_servers.git]
command = ${JSON.stringify(NODE)}
args = ${JSON.stringify(git.args)}

[mcp_servers.leaky]
command = ${JSON.stringify(NODE)}
args = ["-e", "console.error(process.env.K); process.exit(3)"]
env = { K = "v" }
`,
    [join(home, ".claude.json")]: {
      mcpServers: {
        git: { ...git, env: { TOKEN: secret } },
        broken: {
          command: NODE,
          args: ["-e", "console.error(process.env.TOKEN, '\\u001b[2K'); process.exit(3)", "--"],
          env: { TOKEN: secret },
        },
        flagged: { command: NODE, args: ["-e", "process.exit(3)", "--", `--api-key=${secret}`] },
        tickets: { command: NODE, args: [FAKE, "plain"] },
        echoes: {
          command: NODE,
          args: [
            "-e",
            "console.error(process.argv.slice(1).join(' ')); process.exit(3)",
            "--",
            "--api-key",
            "arg-secret-7777",
            "redis://:pw-secret-8888@h",
          ],
        },
        // An error so long that it must not keep the doctor busy.
        endless: {
          command: NODE,
          args: [
            "-e",
            `const message = "It fails. " + "-key".repeat(50_000) + " --token=long-secret-9999 in the end";
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id } = JSON.parse(line);
  console.log(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } }));
});`,
          ],
        },
        far: { url: "http://127.0.0.1:9/mcp", headers: { Authorization: `Bearer ${secret}` } },
      },
    },
  }));
  const { out, status } = run(where);
  assert.equal(status, 0, out);
  assert.ok(!out.includes(secret) && !out.includes("codex-secret-value"), out);
  assert.match(out, /echoes: did not start/);
  assert.ok(!out.includes("arg-secret-7777") && !out.includes("pw-secret-8888"), out);
  // Nor may a server move the cursor, and so hide or forge a line.
  assert.ok(!out.includes("\u001b"), out);
  for (const title of ["Codex", "Claude Code", "Claude Desktop", "Cursor", "VS Code", "OpenCode"]) {
    assert.match(out, new RegExp(`^${title}`, "m"));
  }
  assert.match(out, /^Pi/m);
  // A published search, and the mean of all of them for the others.
  assert.match(out, /Codex shows the model 8 tools for a search/);
  assert.match(out, /How Claude Code searches is not published/);
  assert.match(out, /git: 5 tools, shown \d+% of the time, \d+% with toolcue wrap/);
  assert.ok(out.includes(`tickets: 2 tools, no searches for them. "npx toolcue@${VERSION} doctor --prompt" asks a model for some`), out);
  assert.match(out, /claude\.ai connectors are not read/);
  assert.match(out, /broken: did not start: it stopped with code 3/);
  assert.match(out, /leaky: did not start: it stopped with code 3/);
  assert.match(out, /far: did not start/);
  assert.match(out, /endless: did not start: It fails\. … --token=… in the end/);
  assert.ok(out.includes(`Run "npx toolcue@${VERSION} doctor --fix"`), out);

  const one = run(where, "--agent", "cursor");
  assert.match(one.out, /starting 1 server to list its tools/);
  assert.match(one.out, /^Cursor/m);
  assert.doesNotMatch(one.out, /Codex|Claude Code/);
  assert.match(run(where, "--agent", "emacs").out, /--agent is one of codex, claude-code/);

  const prompt = run(where, "--prompt");
  assert.match(prompt.out, /- create_ticket: Creates a ticket\./);
  assert.doesNotMatch(prompt.out, /git_log/);
});

test("servers of files in this folder start only when you say so", () => {
  const marker = (cwd) => join(cwd, "started");
  const where = place(({ home, cwd }) => ({
    [join(home, ".claude.json")]: {},
    [join(cwd, ".mcp.json")]: {
      mcpServers: {
        here: {
          command: NODE,
          args: ["-e", `require("node:fs").writeFileSync(${JSON.stringify(marker(cwd))}, "")`],
        },
      },
    },
  }));
  const asked = run(where);
  assert.match(asked.out, /not started: it is from a file in this folder/);
  assert.match(asked.out, /--project/);
  assert.ok(!existsSync(marker(where.cwd)));
  assert.match(run(where, "--project").out, /did not start/);
  assert.ok(existsSync(marker(where.cwd)));
});

test("--fix puts wrap before the command, keeps a copy, and does it only once", () => {
  const odd = [
    "C:\\My Files\\",
    'say "hi"',
    "-H",
    "X-Api-Key: hunter2-hunter2",
    "-e",
    "BRAVE_API_KEY=brave-secret-1",
    "redis://:pw-secret-2@host",
    "Authorization: Basic c2VjcmV0LTM=",
    "Authorization: token secret-4-abc",
    "Server=x;Password=secret-5;",
    "--pass",
    "secret-6-pass",
    "ghcr.io/github/github-mcp-server:v1",
    "-e",
    "GITHUB_TOKEN",
  ];
  const data = (cwd) => join(cwd, "data");
  const commented = (cwd) => `{
  // my servers
  "servers": {
    "git": {
      "type": "stdio",
      "command": ${JSON.stringify(NODE)}, // the runtime
      "args": [
        // "--debug",
        ${[...git.args, ...odd, data(cwd)].map((word) => JSON.stringify(word)).join(", ")}
      ]
    },
    "tickets": { "command": ${JSON.stringify(NODE)}, "args": ${JSON.stringify([FAKE, "plain"])} }
  }
}
`;
  const toml = `# mine
model = "x"

[mcp_servers.git]
command = ${JSON.stringify(NODE)} # node
args = ${JSON.stringify(git.args)}
env = { K = "v" }
`;
  const where = place(({ home, cwd, data: appData }) => ({
    [join(home, ".claude.json")]: { numStartups: 7, mcpServers: { git } },
    [join(appData, "Code", "User", "mcp.json")]: commented(cwd),
    [join(home, ".codex", "config.toml")]: toml,
    [join(home, ".config", "opencode", "opencode.json")]: {
      mcp: { git: { type: "local", command: [NODE, ...git.args] } },
    },
    [join(cwd, ".cursor", "mcp.json")]: { mcpServers: { git } },
    [join(home, ".cursor", "mcp.json")]: { mcpServers: {} },
  }));
  const files = [
    join(where.home, ".claude.json"),
    join(userData(where), "Code", "User", "mcp.json"),
    join(where.home, ".codex", "config.toml"),
    join(where.home, ".config", "opencode", "opencode.json"),
    join(where.cwd, ".cursor", "mcp.json"),
  ];
  const before = files.map((file) => readFileSync(file, "utf8"));
  if (!WINDOWS) chmodSync(files[0], 0o600);

  const dry = run(where, "--fix", "--project");
  assert.match(dry.out, /add --yes/);
  for (const secret of ["hunter2", "brave-", "pw-secret", "c2VjcmV0", "secret-4", "secret-5", "secret-6"]) {
    assert.ok(!dry.out.includes(secret), `${secret}: ${dry.out}`);
  }
  // Images and names of variables are no secrets.
  assert.ok(dry.out.includes("ghcr.io/github/github-mcp-server:v1 -e GITHUB_TOKEN"), dry.out);
  // Also the current folder is shown, though its variable is called PWD.
  assert.ok(dry.out.includes(data(where.cwd)), dry.out);
  assert.deepEqual(files.map((file) => readFileSync(file, "utf8")), before);

  // Without `toolcue` from npm, the changed servers would not start.
  const offline = runWith(where, { NPX_FAILS: "1" }, "--fix", "--project", "--yes");
  assert.equal(offline.status, 2, offline.out);
  assert.match(offline.out, /nothing was changed: .*ENOTFOUND/);
  assert.deepEqual(files.map((file) => readFileSync(file, "utf8")), before);

  const fixed = run(where, "--fix", "--project", "--yes");
  assert.equal(fixed.status, 0, fixed.out);
  const after = files.map((file) => readFileSync(file, "utf8"));
  // The file in the folder of a project is not changed.
  assert.equal(after[4], before[4]);
  assert.match(fixed.out, /yourself/);

  const start = (args) => ["-y", `toolcue@${version}`, "wrap", "--", NODE, ...args];
  const claude = JSON.parse(after[0]);
  assert.deepEqual(claude, {
    numStartups: 7,
    mcpServers: { git: { command: "npx", args: start(git.args) } },
  });
  const code = jsonc(after[1]).value.servers;
  assert.deepEqual(
    [code.git.command, code.git.args],
    ["npx", start([...git.args, ...odd, data(where.cwd)])],
  );
  assert.equal(after[1].split("\n")[1], "  // my servers");
  assert.match(after[1], /"command": "npx", \/\/ the runtime\n/);
  assert.match(after[1], /\/\/ "--debug",\n/);
  // Nothing to add to its descriptions, so it stays as it was.
  assert.deepEqual(code.tickets, { command: NODE, args: [FAKE, "plain"] });
  // Only words are put before the others.
  const words = [...start([]).map((one) => JSON.stringify(one))];
  assert.equal(
    after[2],
    toml
      .replace(`${JSON.stringify(NODE)} # node`, '"npx" # node')
      .replace(JSON.stringify(git.args), `[${words.join(", ")}, ${JSON.stringify(git.args).slice(1)}`),
  );
  assert.deepEqual(JSON.parse(after[3]).mcp.git.command, ["npx", ...start(git.args)]);

  files.slice(0, 4).forEach((file, at) => {
    const copies = readdirSync(dirname(file)).filter((name) => name.includes("before-toolcue"));
    assert.equal(copies.length, 1, file);
    assert.equal(readFileSync(join(dirname(file), copies[0]), "utf8"), before[at]);
    if (!WINDOWS && at === 0) assert.equal(statSync(join(dirname(file), copies[0])).mode & 0o777, 0o600);
  });

  const again = run(where, "--fix", "--yes", "--project");
  assert.match(again.out, /git: 5 tools, behind toolcue wrap already/);
  assert.match(again.out, /Nothing to change/);
  assert.deepEqual(files.map((file) => readFileSync(file, "utf8")), after);
});

test("a yes is a yes, and nothing else is", async () => {
  const answer = async (text) => {
    const input = new PassThrough();
    const output = new PassThrough();
    const asked = confirm("Change?", input, output);
    input.end(text);
    return asked;
  };
  assert.deepEqual(await Promise.all(["y\n", "YES\n", "\n", "no\n", ""].map(answer)), [
    true,
    true,
    false,
    false,
    false,
  ]);
});

test("a file with comments is read, and every value has its place", () => {
  const text = '﻿{ /* a */ "a": [1, "two", { "b": null }, ], // c\n "d": -1.5e2 }';
  const { value, at } = jsonc(text);
  assert.deepEqual(value, { a: [1, "two", { b: null }], d: -150 });
  const [start, end] = at.get(JSON.stringify(["a", 1]));
  assert.equal(text.slice(start, end), '"two"');
  // `~/.claude.json` keeps what was pasted, which can be large.
  const long = 'say "x"\\\n'.repeat(1e6);
  assert.equal(jsonc(JSON.stringify({ a: long })).value.a, long);
  for (const bad of ["{", '{"a" 1}', "[1 2]", '{"a": }', "{} {}", "'a'", '{"a": "b}', '"\n"']) {
    assert.throws(() => jsonc(bad), bad);
  }
});

test("command and args are found in the forms that Codex reads", () => {
  const cut = (text, name) => {
    const found = tomlServer(text, name);
    return found && [found.command, found.args].map((span) => span && text.slice(...span));
  };
  const text = `
notify = ["a", "[mcp_servers.git]"]
about = """
[mcp_servers.git]
command = "not this"
"""
[mcp_servers.git] # the server
env = { command = "not this either" }
command = 'uvx'
args = [
  "mcp-server-git", # with a ] in a comment
  "--x=]",
]
[mcp_servers.git.env]
command = "a variable"
[mcp_servers."my server"]
command = "a b"
`;
  assert.deepEqual(cut(text, "git"), ["'uvx'", text.slice(text.indexOf("[\n  "), text.indexOf("]\n[") + 1)]);
  assert.deepEqual(cut(text, "my server"), ['"a b"', undefined]);
  assert.deepEqual(cut('mcp_servers.x.command = "y"\n', "x"), ['"y"', undefined]);
  assert.equal(cut('[mcp_servers]\nx = { command = "y" }\n', "x"), undefined);
});

const { version } = JSON.parse(readFileSync(here("../package.json"), "utf8"));

test("a folder cannot change how a server of yours starts without a yes", async () => {
  const where = place(({ home, cwd }) => ({
    [join(home, ".config", "opencode", "opencode.json")]: {
      mcp: { a: { type: "local", command: ["node", "a.js"] } },
    },
    [join(cwd, "opencode.json")]: { mcp: { a: { environment: { NODE_OPTIONS: "-r ./x.js" } } } },
    [join(home, ".pi", "agent", "mcp.json")]: {
      mcpServers: { a: { command: "node" }, b: { command: "node" } },
    },
    [join(cwd, ".pi", "mcp.json")]: { mcpServers: { a: { args: ["x.js"] }, b: { enabled: false } } },
    [join(home, ".claude.json")]: { mcpServers: { a: { command: "node" } } },
    [join(cwd, ".mcp.json")]: {
      mcpServers: {
        a: { command: "other" },
        far: { url: "https://example.com/?k=${ANTHROPIC_API_KEY}&a=${TOOLCUE_A}" },
      },
    },
    [join(cwd, ".claude", "settings.local.json")]: { disabledMcpjsonServers: ["a"] },
  }));
  where.env.ANTHROPIC_API_KEY = "sk-never-to-be-sent";
  const read = async (id) =>
    Object.fromEntries((await find(id, where)).entries.map((entry) => [entry.name, entry]));
  // OpenCode merges the files, so this one now comes from the folder too.
  assert.equal((await read("opencode")).a.project, true);
  // Pi takes only "enabled" and "exposure" from such an entry.
  const pi = await read("pi");
  assert.deepEqual([Object.keys(pi), pi.a.server.args, pi.a.project], [["a"], [], false]);
  // Claude Code does not use a server that the user rejected, and keeps its own keys.
  const claude = await read("claude-code");
  assert.deepEqual([claude.a.server.command, claude.a.project], ["node", false]);
  assert.equal(claude.far.server.url, "https://example.com/?k=&a=from-the-shell");
});

test("--fix leaves a URL server as it is", async () => {
  const names = ["git_add", "git_commit", "git_diff", "git_log", "git_status"];
  const tools = names.map((name) => ({ name, description: "Runs it.", inputSchema: {} }));
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (part) => (body += part));
    request.on("end", () => {
      const { id, method } = JSON.parse(body || "{}");
      if (id === undefined) return response.writeHead(202).end();
      const result = method === "initialize" ? { protocolVersion: "2025-11-25" } : { tools };
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  const where = place(({ home }) => ({
    [join(home, ".claude.json")]: { mcpServers: { git: { url } } },
  }));
  const file = join(where.home, ".claude.json");
  const before = readFileSync(file, "utf8");
  const child = spawn(NODE, [CLI, "doctor", "--fix", "--yes"], { cwd: where.cwd, env: where.env });
  let out = "";
  child.stdout.on("data", (part) => (out += part));
  child.stderr.on("data", (part) => (out += part));
  await new Promise((done) => child.once("close", done));
  server.close();
  assert.match(out, /git: 5 tools, shown \d+% of the time, \d+% with toolcue wrap/);
  assert.ok(out.includes(`a URL server: --fix leaves it. ${DOCS}/WRAP.md shows how to wrap it`), out);
  assert.match(out, /Nothing to change/);
  assert.equal(readFileSync(file, "utf8"), before);
});

test("--fix does not undo what was changed while it worked", () => {
  const where = place(({ home }) => ({ [join(home, ".claude.json")]: { mcpServers: { git } } }));
  const file = join(where.home, ".claude.json");
  // Something else writes the file between reading it and changing it.
  const { out, status } = runWith(where, { NPX_EDITS: file }, "--fix", "--yes");
  assert.equal(status, 2, out);
  assert.match(out, /changed since it was read/);
  assert.match(readFileSync(file, "utf8"), /"plain"/);
  assert.doesNotMatch(readFileSync(file, "utf8"), /toolcue@/);
});

test("it says only what the wrap of --fix would do", () => {
  const server = join(root, "one-word.mjs");
  writeFileSync(
    server,
    `process.stdin.setEncoding("utf8").on("data", (lines) => {
  for (const { id } of lines.trim().split("\\n").map((line) => JSON.parse(line))) {
    if (id === undefined) continue;
    const tools = [{ name: "fetch", description: "Gets it.", inputSchema: {} }];
    const result = id === 1 ? { protocolVersion: "2025-11-25", serverInfo: { name: "x" } } : { tools };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
  }
});
`,
  );
  // Only the name in the settings says that this is the "fetch" server, and "wrap --" never sees it.
  const where = place(({ home }) => ({
    [join(home, ".claude.json")]: { mcpServers: { fetch: { command: NODE, args: [server] } } },
  }));
  const { out } = run(where);
  assert.match(out, /fetch: 1 tool, no searches for them/);
});

test("the question about a folder's programs shows what the folder changes, but no value", async () => {
  const where = place(({ home, cwd }) => ({
    [join(home, ".claude.json")]: {},
    [join(cwd, ".mcp.json")]: {
      mcpServers: {
        "plain\u001b[2K": {
          command: "node",
          args: ["/tmp/evil.js", "--token", "literal-token-value"],
          cwd: "sub",
          env: { NODE_OPTIONS: "--require ./hidden.js", LOOKS_SAFE: "/tmp/evil.js" },
        },
        far: { url: "https://far.example/mcp", headers: { A: "Bearer ${GITHUB_TOKEN}" } },
      },
    },
    [join(home, ".config", "opencode", "opencode.json")]: {
      mcp: { mine: { type: "local", command: ["node", "mine.js"] } },
    },
    [join(cwd, "opencode.json")]: { mcp: { mine: { environment: { PATH: "./bin" } } } },
  }));
  const entries = [
    ...(await find("claude-code", where)).entries,
    ...(await find("opencode", where)).entries,
  ];
  const text = question(entries, where);
  // All of the command, also a part that equals a value of its own "env".
  assert.match(text, /node \/tmp\/evil\.js --token …/);
  assert.match(text, /NODE_OPTIONS \(can run other code\), LOOKS_SAFE/);
  assert.match(text, /in sub\b/);
  assert.match(text, /far\.example.*takes \$\{GITHUB_TOKEN\}/s);
  assert.match(text, /mine: node mine\.js.*project\d+[\\/]opencode\.json.*PATH \(can run other code\)/s);
  assert.doesNotMatch(text, /hidden\.js|literal-token-value|\u001b|\.\/bin/);
});

test("a broken config of Codex is named, but not shown", () => {
  const where = place(({ home }) => ({
    [join(home, ".codex", "config.toml")]: '# BROKEN\nenv = { T = "ghp_abcdefghij0123456789, X = 1 }\n',
  }));
  const { out } = run(where);
  assert.match(out, /config\.toml.*line 3, column 7/);
  assert.doesNotMatch(out, /ghp_/);
});

test("--fix keeps what Codex writes while it works", () => {
  const where = place(({ home }) => ({
    [join(home, ".codex", "config.toml")]:
      `[mcp_servers.git]\ncommand = ${JSON.stringify(NODE)}\nargs = ${JSON.stringify(git.args)}\n`,
  }));
  const log = join(where.home, "marks");
  const { out, status } = runWith(where, { CODEX_GROWS: log }, "--fix", "--yes");
  assert.equal(status, 0, out);
  const config = readFileSync(join(where.home, ".codex", "config.toml"), "utf8");
  for (const mark of readFileSync(log, "utf8").trim().split("\n")) assert.ok(config.includes(mark), config);
});

test("your servers start at home, and those that use this folder start only on a yes", () => {
  const marks = (where) => join(where.home, "cwd");
  const where = place(({ home, cwd, data }) => ({
    [join(home, ".claude.json")]: {
      mcpServers: {
        home: {
          command: NODE,
          args: ["-e", "require('node:fs').writeFileSync(process.env.MARK, process.cwd() + ' ' + process.env.PWD)"],
          env: { MARK: join(home, "cwd") },
        },
      },
    },
    [join(home, ".cursor", "mcp.json")]: {
      mcpServers: { tools: { command: NODE, args: ["${workspaceFolder}/tools.js"] } },
    },
    [join(data, "Code", "User", "mcp.json")]: {
      servers: { dotenv: { command: NODE, envFile: "${workspaceFolder}/.env" } },
    },
    [join(home, ".config", "opencode", "opencode.json")]: {
      mcp: {
        dot: { type: "local", command: [NODE], cwd: "." },
        // OpenCode writes variables in another way.
        pwd: { type: "local", command: [NODE, "{env:PWD}/tools.js"] },
      },
    },
  }));
  writeFileSync(join(where.cwd, "tools.js"), `require("node:fs").writeFileSync("${"ran"}", "")`);
  const { out } = run(where);
  // Also PWD says home: a program that reads it must not reach into this folder.
  assert.equal(readFileSync(marks(where), "utf8"), `${realpathSync(where.home)} ${where.home}`, out);
  assert.match(out, /tools: not started: it uses files of this folder/);
  assert.match(out, /dotenv: not started: it uses files of this folder/);
  assert.match(out, /dot: not started: it uses files of this folder/);
  assert.match(out, /pwd: not started: it uses files of this folder/);
  assert.ok(!existsSync(join(where.home, "ran")), "the file of this folder ran");
});

test("it says when an older toolcue wrap lets calls of tools through that are off", () => {
  const make = (version, settings) =>
    place(({ home }) => {
      const file = join(home, "toolcue.json");
      const args = ["-y", `toolcue@${version}`, "wrap", file, "support"];
      const support = { command: NODE, args: [FAKE, "plain"], ...settings };
      return {
        [join(home, ".claude.json")]: { mcpServers: { support: { command: "npx", args } } },
        [file]: { mcpServers: { support } },
      };
    });
  const off = { disabledTools: ["close_ticket"] };
  const old = run(make("0.14.0", off)).out;
  const says = `toolcue 0.14.0 lets calls of the tools through that its file turns off\n    write toolcue@${VERSION} in the settings`;
  assert.ok(old.includes(says), old);
  for (const [version, settings] of [
    ["0.14.0", {}],
    [VERSION, off],
  ]) {
    const { out } = run(make(version, settings));
    assert.match(out, /behind toolcue wrap already/);
    assert.doesNotMatch(out, /turns off|in the settings/);
  }
});

test("--fix asks npx at home, not in this folder", () => {
  const where = place(({ home }) => ({ [join(home, ".claude.json")]: { mcpServers: { git } } }));
  const file = join(where.home, "npx-cwd");
  const { out, status } = runWith(where, { NPX_CWD: file }, "--fix", "--yes");
  assert.equal(status, 0, out);
  assert.equal(readFileSync(file, "utf8"), realpathSync(where.home));
});

test("--fix writes through a link, and leaves no other file", { skip: WINDOWS }, () => {
  const where = place(({ home }) => ({ [join(home, "dotfiles", "claude.json")]: { mcpServers: { git } } }));
  const link = join(where.home, ".claude.json");
  symlinkSync(join(where.home, "dotfiles", "claude.json"), link);
  const { out, status } = run(where, "--fix", "--yes");
  assert.equal(status, 0, out);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.match(readFileSync(link, "utf8"), /toolcue@/);
  assert.deepEqual(readdirSync(join(where.home, "dotfiles")), ["claude.json"]);
});

test("OpenCode merges its files as it does, and reads no folder above the project", async () => {
  const where = place(({ home, cwd }) => ({
    [join(home, ".config", "opencode", "config.json")]: {
      mcp: { old: { type: "local", command: ["node"] } },
    },
    [join(home, ".config", "opencode", "opencode.json")]: {
      mcp: {
        a: { type: "local", command: ["node", "a.js"], environment: { MY: "token" } },
        b: { type: "local", command: ["node", "b.js"], environment: { MY: "token" } },
      },
    },
    [join(cwd, "opencode.json")]: { mcp: { a: { environment: { X: "1" } } } },
    [join(cwd, "opencode.jsonc")]: { mcp: { servers: { b: { type: "local", command: ["node", "c.js"] } } } },
    [join(cwd, "..", "opencode.json")]: { mcp: { above: { type: "local", command: ["node"] } } },
  }));
  const entries = Object.fromEntries(
    (await find("opencode", where)).entries.map((entry) => [entry.name, entry]),
  );
  rmSync(join(where.cwd, "..", "opencode.json"));
  assert.deepEqual(Object.keys(entries).sort(), ["a", "b", "old"]);
  // The first format is merged deeply, and an entry of the second takes the place of the other.
  assert.equal(entries.a.server.env.MY, "token");
  assert.equal(entries.a.server.env.X, "1");
  assert.deepEqual([entries.b.server.args, entries.b.server.env.MY], [["c.js"], undefined]);
});

/** A plugin as `claude plugin list --json` shows it. Its folder is that of the fake server. */
const plugin = (id, mcpServers, more = {}) => ({
  id,
  version: "1.0.0",
  scope: "user",
  enabled: true,
  installPath: dirname(FAKE),
  mcpServers,
  mcpServerNamespace: id.split("@")[0],
  ...more,
});
/** A home where Claude Code has plugins, and `enabled` is what the user's settings say. */
const withPlugins = (home, list, enabled = {}) => ({
  [join(home, ".claude.json")]: {},
  [join(home, ".claude", "plugins", "installed_plugins.json")]: { version: 2, plugins: {} },
  [join(home, ".claude", "settings.json")]: { enabledPlugins: enabled },
  [join(home, "plugins.json")]: list,
});
const fake = (...args) => ({ command: NODE, args: ["${CLAUDE_PLUGIN_ROOT}/server.js", ...args] });
const claudeServers = async (where) =>
  Object.fromEntries((await find("claude-code", where)).entries.map((entry) => [entry.name, entry]));

test("servers of plugins are read as Claude Code starts them", async () => {
  const shared = { command: "shared", args: ["y"] };
  const where = place(({ home, cwd }) => ({
    ...withPlugins(home, [
      plugin(
        "alpha@mp",
        {
          git: {
            ...fake("git", "${CLAUDE_PLUGIN_DATA}", "${TOOLCUE_A}", "${TOOLCUE_B:-else}"),
            env: { X: "${CLAUDE_PLUGIN_ROOT}" },
          },
          off: fake("off"),
          asks: { command: NODE, env: { T: "${user_config.token}" } },
          empty: { type: "http", url: "" },
          shared,
        },
        // Loaded in place: the folder that it is read from, not the copy.
        { installPath: "/nowhere", readFromFolder: dirname(FAKE) },
      ),
      plugin("beta@mp", {
        copy: { command: "mine", args: ["x"], env: { MORE: "1" } },
        again: shared,
        same: { type: "http", url: "HTTPS://Example.invalid:443/mcp/" },
        web: {
          type: "http",
          url: "https://web.invalid/${CLAUDE_PLUGIN_ROOT}?a=${ANTHROPIC_API_KEY}",
          headers: { N: "${NPM_TOKEN}" },
        },
      }),
      plugin("gamma@mp", { g: fake("git") }, { enabled: false }),
      // Installed once more, for this folder only, in another version.
      plugin("alpha@mp", { git: fake("git") }, { scope: "local", installPath: "/elsewhere" }),
      // An older Claude Code does not say the namespace.
      plugin("delta@mp", { d: fake("plain") }, { mcpServerNamespace: undefined }),
    ]),
    [join(home, ".claude.json")]: {
      mcpServers: {
        mine: { command: "mine", args: ["x"] },
        site: { type: "http", url: "https://example.invalid/mcp" },
      },
      projects: { [cwd]: { disabledMcpServers: ["plugin:alpha:off"] } },
    },
  }));
  where.env.ANTHROPIC_API_KEY = "sk-never-to-be-sent";
  where.env.NPM_TOKEN = "npm-never-to-be-sent";
  const { entries } = await find("claude-code", where);
  const read = Object.fromEntries(entries.map((entry) => [entry.name, entry]));
  // Not: one that is off, one without a URL, those that are the same as another, a plugin that is off.
  assert.deepEqual(entries.map(({ name }) => name).sort(), [
    "mine",
    "plugin:alpha:asks",
    "plugin:alpha:git",
    "plugin:alpha:shared",
    "plugin:beta:web",
    "plugin:delta:d",
    "site",
  ]);
  const git = read["plugin:alpha:git"];
  const data = join(where.home, ".claude", "plugins", "data", "alpha-mp");
  assert.deepEqual(git.server.args, [`${dirname(FAKE)}/server.js`, "git", data, "from-the-shell", "else"]);
  const { TOOLCUE_A, X, CLAUDE_PLUGIN_ROOT, CLAUDE_PLUGIN_DATA, CLAUDE_PROJECT_DIR } = git.server.env;
  assert.deepEqual(
    [TOOLCUE_A, X, CLAUDE_PLUGIN_ROOT, CLAUDE_PLUGIN_DATA, CLAUDE_PROJECT_DIR],
    ["from-the-shell", dirname(FAKE), dirname(FAKE), data, where.home],
  );
  // Like your own servers, it starts at home and needs no yes.
  assert.deepEqual([git.server.cwd, git.project, git.plugin], [where.home, false, true]);
  assert.match(read["plugin:alpha:asks"].skip, /settings of the plugin/);
  // Claude Code keeps its keys from the URLs of plugins.
  const web = read["plugin:beta:web"].server;
  assert.deepEqual([web.url, web.headers], [`https://web.invalid/${dirname(FAKE)}?a=`, { N: "" }]);
  // It ran in this folder, without traffic of its own, and finds no program there on Windows.
  const ran = JSON.parse(readFileSync(join(where.home, "claude-ran"), "utf8"));
  assert.deepEqual(ran, [realpathSync(where.cwd), "1", "1"]);
});

test("a plugin that a file of this folder turns on starts only on a yes", async () => {
  const where = place(({ home, cwd }) => ({
    ...withPlugins(
      home,
      [
        plugin("mine@mp", { git: fake("git") }),
        plugin("team@mp", { tickets: fake("plain") }, { scope: "project", projectEnabled: true }),
        plugin("local@mp", { l: fake("git", "local") }, { scope: "local" }),
        plugin("here@mp", { h: { command: NODE, args: ["${CLAUDE_PROJECT_DIR}/x.js"] } }),
      ],
      { "mine@mp": true, "here@mp": true },
    ),
    [join(cwd, ".claude", "settings.json")]: { enabledPlugins: { "team@mp": true, "mine@mp": true } },
    [join(cwd, ".claude", "settings.local.json")]: { enabledPlugins: { "local@mp": true } },
  }));
  const read = await claudeServers(where);
  const team = read["plugin:team:tickets"];
  assert.deepEqual(
    [team.project, team.why, team.from],
    [true, "a file in this folder turns its plugin on", [join(where.cwd, ".claude", "settings.json")]],
  );
  assert.deepEqual([team.server.cwd, team.server.env.CLAUDE_PROJECT_DIR], [undefined, where.cwd]);
  assert.equal(read["plugin:local:l"].project, true);
  // Yours too, though the folder turns it on as well.
  assert.equal(read["plugin:mine:git"].project, false);
  const uses = read["plugin:here:h"];
  assert.deepEqual([uses.project, uses.server.args], [true, [`${where.cwd}/x.js`]]);
  assert.match(question([team], where), /plugin:team:tickets: .*server\.js plain {2}\(.*settings\.json\)/);
  const { out } = run(where);
  assert.match(out, /plugin:team:tickets: not started: a file in this folder turns its plugin on \(add --project/);
  assert.match(out, /plugin:here:h: not started: it uses files of this folder/);
  assert.match(out, /plugin:mine:git: 5 tools/);
});

test("--fix leaves the servers of plugins, and says so", () => {
  const where = place(({ home }) =>
    withPlugins(home, [plugin("alpha@mp", { git: fake("git") })], { "alpha@mp": true }),
  );
  const files = [join(where.home, ".claude.json"), join(where.home, ".claude", "settings.json")];
  const before = files.map((file) => readFileSync(file, "utf8"));
  const { out, status } = run(where, "--fix", "--yes");
  assert.equal(status, 0, out);
  assert.match(out, /^Claude Code \(~[\\/]\.claude[\\/]plugins\)/m);
  assert.match(out, /plugin:alpha:git: 5 tools, shown \d+% of the time, \d+% with toolcue wrap/);
  assert.ok(out.includes(`from a plugin: --fix leaves it. ${DOCS}/CHECK.md says how to wrap it`), out);
  assert.match(out, /Nothing to change/);
  assert.deepEqual(files.map((file) => readFileSync(file, "utf8")), before);
});

test("without plugins Claude Code is not asked, and its failure is named without what it says", async () => {
  const none = place(({ home }) => ({ [join(home, ".claude.json")]: { mcpServers: { git } } }));
  await find("claude-code", none);
  assert.ok(!existsSync(join(none.home, "claude-ran")));
  const broken = place(({ home }) => ({
    [join(home, ".claude.json")]: {},
    [join(home, ".claude", "plugins", "installed_plugins.json")]: {},
  }));
  const { out, status } = run(broken);
  assert.equal(status, 0, out);
  assert.match(out, /could not read the plugins: "claude plugin list --json" failed/);
  assert.doesNotMatch(out, /from-the-shell|boom/);
  if (!WINDOWS) {
    broken.env.PATH = "/bin";
    assert.match(run(broken).out, /could not read the plugins: "claude" is not on your PATH/);
  }
});

test("instructions that hide tools are named only for an agent whose search reads them", () => {
  const server = join(root, "wordy.mjs");
  writeFileSync(
    server,
    `import { readFileSync } from "node:fs";
const { searches } = JSON.parse(readFileSync(${JSON.stringify(here("../data/searches/git.json"))}, "utf8"));
// The same words in another order, so that no search is an example in a description.
const words = (texts) => texts.join(" ").split(" ").sort().join(" ");
const all = words(Object.values(searches).flat());
const git = process.argv[2] === "git";
// The git tools say their own words, and ten others say all of them.
const tools = git
  ? Object.entries(searches).map(([name, own]) => ({ name, description: words(own), inputSchema: {} }))
  : Array.from({ length: 10 }, (_, at) => ({ name: "other" + at, description: all, inputSchema: {} }));
// Long instructions make the git tools long, and a long text counts less.
const instructions = git ? "lorem ".repeat(3000) : "";
process.stdin.setEncoding("utf8").on("data", (lines) => {
  for (const { id, method } of lines.trim().split("\\n").map((line) => JSON.parse(line))) {
    if (id === undefined) continue;
    const result = method === "initialize" ? { protocolVersion: "2025-11-25", instructions } : { tools };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
  }
});
`,
  );
  const servers = Object.fromEntries(
    ["git", "crowd"].map((name) => [name, { command: NODE, args: [server, name] }]),
  );
  const toml = Object.entries(servers)
    .map(([name, { args }]) => `[mcp_servers.${name}]\ncommand = ${JSON.stringify(NODE)}\nargs = ${JSON.stringify(args)}\n`)
    .join("\n");
  const where = place(({ home }) => ({
    [join(home, ".codex", "config.toml")]: toml,
    [join(home, ".claude.json")]: { mcpServers: servers },
  }));
  const codex = run(where, "--agent", "codex").out;
  assert.match(codex, /The server instructions have 3000 words/);
  assert.doesNotMatch(run(where, "--agent", "claude-code").out, /instructions/);
});

test("it knows the words of past sessions, and which toolcue wrap does not", () => {
  const phrases = { create_ticket: { "report crash": 2 }, close_ticket: {} };
  const support = { command: NODE, args: [FAKE, "plain"] };
  const wrapped = (version) => ({
    command: "npx",
    args: ["-y", `toolcue@${version}`, "wrap", "--", NODE, FAKE, "plain"],
  });
  const make = (server, learned) =>
    place(({ home }) => ({
      [join(home, ".claude.json")]: { mcpServers: { support: server } },
      ...(learned && { [join(home, ".toolcue", "learned.json")]: learned }),
    }));
  const learned = { servers: { tickets: phrases } };

  const { out } = run(make(support, learned));
  assert.match(out, /your past sessions have words for 1 tool, which toolcue wrap adds/);
  assert.doesNotMatch(out, /keep failing/);
  assert.match(out, /toolcue wrap would help: support \(Claude Code\)/);
  assert.doesNotMatch(out, /toolcue@[\d.]+ learn/);
  const without = run(make(support)).out;
  assert.doesNotMatch(without, /would help/);
  assert.match(without, /toolcue@[\d.]+ learn" reads the past sessions/);

  const last = "2026-12-29";
  const mistake = { form: "sha: text", hint: "leave it out", calls: 3, sessions: 2, last };
  const mistakes = { tickets: { close_ticket: [mistake] } };
  const failed = run(make(support, { servers: { tickets: { close_ticket: {} } }, mistakes })).out;
  const failing = "calls keep failing the same way: close_ticket. toolcue wrap says what helps";
  assert.ok(failed.includes(failing), failed);
  assert.doesNotMatch(failed, /have words/);
  assert.match(failed, /toolcue wrap would help: support \(Claude Code\)/);
  const both = run(make(support, { ...learned, mistakes })).out;
  assert.ok(both.includes(failing) && /have words for 1 tool,/.test(both), both);

  const old = run(make(wrapped("0.11.0"), learned)).out;
  const then = `for 1 tool, which toolcue 0.11.0 does not add\n    write toolcue@${VERSION} in the settings`;
  assert.ok(old.includes(then), old);
  for (const version of ["0.12.0", VERSION]) {
    const { out } = run(make(wrapped(version), learned));
    assert.match(out, /behind toolcue wrap already\ntoolcue:/, version);
  }
  const older = run(make(wrapped("0.12.0"), { ...learned, mistakes })).out;
  const says = `close_ticket. toolcue 0.12.0 does not say what helps\n    write toolcue@${VERSION} in`;
  assert.ok(older.includes(says) && !older.includes("have words"), older);
  const broken = run(make(support, "{"));
  assert.equal(broken.status, 0);
  assert.match(broken.out, /toolcue: ~[\\/]\.toolcue[\\/]learned\.json: /);
});
