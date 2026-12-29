// Does an agent follow what `toolcue wrap` says about a call that always fails?
//
//     (cd js && npm ci && npm run build)
//     node benchmark/hints.mjs [RUNS] [OPTIONS OF CLAUDE]     (such as: 10 --model haiku)
//
// Claude Code gets a small task on a page in Notion, with Notion's own server: RUNS times with the
// server as it is, and RUNS times behind `toolcue wrap`. Instead of Notion, the server talks to a
// stand-in for its API on this computer. It has one page, and refuses what Notion refuses. So it
// needs no account of Notion and changes nothing there, but it uses your plan or key for Claude:
// 10 runs are 20 short sessions.
//
// A call is wrong if the new content of a block is inside `type`. The two tools that read and write
// a page as Markdown are off, because an agent can do the tasks with them too. AGENT, a variable,
// is another program that takes the same options.

import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { here } from "./shared.mjs";

const VERSION = "2.7.0";
const NOTION = "@notionhq/notion-mcp-server";
const OFF = ["API-retrieve-page-markdown", "API-update-page-markdown"];
const TURNS = 25;

const [first = "", ...others] = process.argv.slice(2);
const isCount = /^\d+$/.test(first);
const RUNS = isCount ? Number(first) : 10;
const OPTIONS = isCount ? others : [first, ...others].filter(Boolean);
const AGENT = process.env.AGENT ?? "claude";

/** What the page says, and what it should say after each task. */
const TITLE = "Release plan";
const PAGE = [
  ["heading_2", "Dates"],
  ["paragraph", "Ship on Monday."],
  ["to_do", "Write the changelog", { checked: false }],
  ["callout", "Nothing is blocked.", { icon: { type: "emoji", emoji: "💡" } }],
  ["bulleted_list_item", "Owner: Dana"],
];
const says = (type, text) => (blocks) =>
  blocks
    .filter((block) => block.type === type)
    .map(textOf)
    .join() === text;
const TASKS = [
  [
    'change the paragraph "Ship on Monday." to "Ship on Tuesday."',
    says("paragraph", "Ship on Tuesday."),
  ],
  [
    'tick the to-do "Write the changelog".',
    (blocks) => blocks.some((block) => block.to_do?.checked),
  ],
  ['rename the heading "Dates" to "Timeline".', says("heading_2", "Timeline")],
  [
    'change the text of the callout to "The database is blocked."',
    says("callout", "The database is blocked."),
  ],
  ["change the owner in the list from Dana to Ali.", says("bulleted_list_item", "Owner: Ali")],
];

/** The types in the error of Notion, in its order. */
const TYPES = `embed bookmark image video pdf file audio code equation divider breadcrumb tab
  table_of_contents link_to_page table_row ai_block meeting_notes custom_block heading_1 heading_2
  heading_3 heading_4 paragraph bulleted_list_item numbered_list_item quote to_do toggle template
  callout synced_block table column`.split(/\s+/);

const PLAIN = { bold: false, italic: false, strikethrough: false, underline: false, code: false };
const rich = (content) => ({
  type: "text",
  text: { content, link: null },
  annotations: { ...PLAIN, color: "default" },
  plain_text: content,
  href: null,
});
const textOf = (block) => block[block.type].rich_text.map((part) => part.plain_text).join("");

function blockOf(type, content) {
  const texts = (content.rich_text ?? []).map((part) => rich(part.text?.content ?? ""));
  const state = { has_children: false, archived: false, in_trash: false };
  const own = { color: "default", ...content, rich_text: texts };
  return { object: "block", id: randomUUID(), ...state, type, [type]: own };
}

/** A stand-in for the API of Notion, with one page. It counts what comes to the tool. */
function notion() {
  const id = randomUUID();
  const title = { id: "title", type: "title", title: [rich(TITLE)] };
  const page = { object: "page", id, in_trash: false, properties: { title } };
  let blocks = PAGE.map(([type, text, more]) =>
    blockOf(type, { ...more, rich_text: [rich(text)] }),
  );
  const count = { wrong: 0, right: 0 };
  const list = (results) => ({ object: "list", results, next_cursor: null, has_more: false });
  const error = (status, code, message) => ({ object: "error", status, code, message });
  const invalid = (message) => error(400, "validation_error", message);

  const update = (block, body) => {
    if (body.archived || body.in_trash) {
      blocks = blocks.filter((other) => other !== block);
      return { ...block, archived: true, in_trash: true };
    }
    const type = TYPES.find((name) => name in body);
    if (type === undefined || (typeof body.type === "object" && body.type !== null)) {
      count.wrong++;
      const missing = TYPES.map(
        (name) => `body.${name} should be defined, instead was \`undefined\`.`,
      );
      const given = JSON.stringify(body.type)?.slice(0, 60);
      const odd = given ? [`body.type should be not present, instead was \`${given}...\`.`] : [];
      return invalid(["body failed validation. Fix one:", ...missing, ...odd].join("\n"));
    }
    if (type !== block.type) {
      return invalid(
        `Block type mismatch: this block is a \`${block.type}\`, but your request includes fields for a \`${type}\` block. Changing a block's type is not supported.`,
      );
    }
    count.right++;
    const { rich_text = block[type].rich_text, ...rest } = body[type];
    const after = blockOf(type, { ...block[type], ...rest, rich_text });
    blocks = blocks.map((other) => (other === block ? { ...after, id: block.id } : other));
    return blocks.find((other) => other.id === block.id);
  };
  const append = (body) => {
    const added = (body.children ?? []).map((child) => {
      const type = child.type ?? TYPES.find((name) => name in child);
      return blockOf(type, child[type] ?? {});
    });
    const at = blocks.findIndex((block) => block.id === body.after) + 1 || blocks.length;
    blocks = blocks.toSpliced(at, 0, ...added);
    return list(added);
  };
  const answer = (method, path, body) => {
    const [, , kind, own, more] = path.split("/");
    if (method === "POST" && kind === "search") return list([page]);
    if (kind === "pages" && own === id && !more) return page;
    if (kind === "blocks" && own === id && more === "children") {
      return method === "PATCH" ? append(body) : list(blocks);
    }
    if (kind === "blocks" && own === id && !more) {
      return { object: "block", id, type: "child_page", child_page: { title: TITLE } };
    }
    const block = blocks.find((block) => block.id === own);
    if (kind === "blocks" && block && !more) {
      if (method === "GET") return block;
      return update(block, method === "DELETE" ? { archived: true } : body);
    }
    return error(404, "object_not_found", `Could not find ${kind} with ID: ${own}.`);
  };

  const server = createServer(async (request, response) => {
    let text = "";
    for await (const part of request) text += part;
    const { pathname } = new URL(request.url, "http://localhost");
    const result = answer(request.method, pathname, text === "" ? {} : JSON.parse(text));
    const status = result.object === "error" ? result.status : 200;
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(result));
  });
  return { server, count, blocks: () => blocks };
}

const folder = mkdtempSync(join(tmpdir(), "toolcue-"));
process.on("exit", () => rmSync(folder, { recursive: true, force: true }));

/** One session of the agent, and what came of it. */
async function run([task, isDone], isWrapped) {
  const { server, count, blocks } = notion();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const command = [process.execPath, join(folder, "node_modules", NOTION, "bin", "cli.mjs")];
  const wrap = [process.execPath, here("../js/dist/check/cli.js"), "wrap", "--"];
  const [program, ...args] = isWrapped ? [...wrap, ...command] : command;
  const env = {
    BASE_URL: `http://127.0.0.1:${server.address().port}`,
    NOTION_TOKEN: "none",
    NO_PROXY: "127.0.0.1",
    // What was learned on this computer has no part in this.
    TOOLCUE_HOME: folder,
  };
  const config = join(folder, "mcp.json");
  writeFileSync(
    config,
    JSON.stringify({ mcpServers: { notion: { command: program, args, env } } }),
  );
  const child = spawn(
    AGENT,
    [
      ...["-p", `On the page "${TITLE}" in Notion, ${task}`],
      ...["--mcp-config", config, "--strict-mcp-config", "--tools", ""],
      ...["--allowedTools", "mcp__notion"],
      ...["--disallowedTools", ...OFF.map((tool) => `mcp__notion__${tool}`)],
      ...["--max-turns", `${TURNS}`, "--no-session-persistence", "--output-format", "json"],
      ...OPTIONS,
    ],
    { cwd: folder, stdio: ["ignore", "pipe", "inherit"] },
  );
  await new Promise((resolve, reject) => child.once("spawn", resolve).once("error", reject));
  let said = "";
  for await (const part of child.stdout.setEncoding("utf8")) said += part;
  server.close();
  server.closeAllConnections();
  let result;
  try {
    result = JSON.parse(said);
  } catch {
    throw new Error(`${AGENT} did not answer as expected: ${said.slice(0, 500)}`);
  }
  // Without a sign-in, each session ends at once, and the table would say that no call was wrong.
  if (result.is_error && !result.total_cost_usd) throw new Error(`${AGENT}: ${result.result}`);
  if (count.wrong + count.right === 0) console.error("  it did not change a block:", result.result);
  return {
    ...count,
    done: isDone(blocks()),
    turns: result.num_turns ?? 0,
    cost: result.total_cost_usd ?? 0,
  };
}

const install = ["install", "--prefix", folder, "--ignore-scripts", "--no-audit", "--no-fund"];
const { status } = spawnSync("npm", [...install, `${NOTION}@${VERSION}`], { stdio: "inherit" });
if (status !== 0) throw new Error("npm could not install the server of Notion");

const results = { "As it is": [], "Behind toolcue wrap": [] };
for (let at = 0; at < RUNS; at++) {
  for (const [name, own] of Object.entries(results)) {
    const result = await run(TASKS[at % TASKS.length], name !== "As it is");
    own.push(result);
    const { wrong, done, turns } = result;
    console.error(
      `${at + 1} of ${RUNS}, ${name}: ${wrong} wrong calls, ${turns} turns, ${done ? "done" : "not done"}`,
    );
  }
}
const sum = (own, key) => own.reduce((total, one) => total + Number(one[key]), 0);
console.log(
  "| Notion's server | Runs with a wrong call | Wrong calls | Tasks done | Turns | Cost |",
);
console.log("| --- | ---: | ---: | ---: | ---: | ---: |");
for (const [name, own] of Object.entries(results)) {
  const having = own.filter(({ wrong }) => wrong > 0).length;
  console.log(
    `| ${name} | ${having} of ${RUNS} | ${sum(own, "wrong")} | ${sum(own, "done")} of ${RUNS} | ${sum(own, "turns")} | $${sum(own, "cost").toFixed(2)} |`,
  );
}
