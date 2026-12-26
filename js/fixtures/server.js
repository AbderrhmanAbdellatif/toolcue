// An MCP server for the tests of `toolcue check` and `toolcue wrap`. The argument says how it behaves.
const [kind] = process.argv.slice(2);
const say = (message) => console.log(JSON.stringify({ jsonrpc: "2.0", ...message }));
const tool = (name, description) => ({ name, description, inputSchema: { type: "object" } });
const GIT = ["git_add", "git_commit", "git_diff", "git_log", "git_status"];
const PAGES = {
  first: { tools: [tool("create_ticket", "Creates a ticket.")], nextCursor: "second" },
  second: { tools: [tool("close_ticket", "Closes a ticket.")] },
  git: { tools: GIT.map((name) => tool(name, "Runs it.")) },
};
const about = { capabilities: { tools: {} }, instructions: "Tickets of the support team." };
const NEW = "2026-07-28";

if (kind === "argv") {
  const given = `${JSON.stringify(process.argv.slice(3))}\n`;
  process.stdout.write(given, () => process.exit(0));
}
if (kind === "silent") console.error("Waiting for the database.");
if (kind === "broken") {
  console.error("The token is missing.");
  process.exit(3);
}

// Not with `readline`, which in new versions of Node also ends lines at a line separator.
let rest = "";
process.stdin.setEncoding("utf8").on("data", (part) => {
  const lines = (rest + part).split("\n");
  rest = lines.pop();
  lines.forEach(answer);
});

function answer(line) {
  const { id, method, params, result } = JSON.parse(line);
  if (result) return say({ id: 1, result: hello() });
  if (kind === "silent" || id === undefined) return;
  if (method === "initialize") {
    if (kind === "stateless") return say({ id, error: { code: -32601, message: "No method" } });
    if (kind !== "chatty") return say({ id, result: hello() });
    console.log("Server is starting...");
    say({ method: "notifications/message", params: {} });
    return say({ id: 1, method: "ping" });
  }
  const meta = params?._meta?.["io.modelcontextprotocol/protocolVersion"];
  if ((kind === "stateless") !== (meta === NEW)) return say({ id, error: { code: -32602 } });
  if (method === "server/discover") {
    const _meta = { "io.modelcontextprotocol/serverInfo": { name: "tickets", version: "1" } };
    return say({ id, result: { ...about, supportedVersions: [NEW], _meta } });
  }
  const page = params.cursor ?? (kind === "git" ? "git" : "first");
  if (method === "tools/list") return say({ id, result: PAGES[page] });
  // The text has a line separator, which JSON allows and which must not end a line.
  if (method === "tools/call")
    return say({ id, result: { params, pid: process.pid, "\u2028": 1 } });
  say({ id, error: { code: -32601, message: "Method not found" } });
}

function hello() {
  const secret = process.env.TOOLCUE_TEST_SECRET ?? "nothing";
  const instructions = kind === "environment" ? `It sees ${secret}.` : about.instructions;
  const serverInfo = { name: "tickets", version: "1" };
  return { ...about, instructions, protocolVersion: "2025-11-25", serverInfo };
}
