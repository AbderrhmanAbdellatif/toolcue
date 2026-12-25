// Compares the tool searches of five more agents and libraries, on the same data.
//
//     python3 benchmark/prepare.py
//     (cd js && npm ci && npm run build)
//     cd benchmark
//     npm install --no-save @opencode/codemode@2.6.7 effect@4.1.0 @tanstack/ai@1.16.0 \
//       @librechat/agents@4.2.41 pi-mcp-adapter@7.0.1 ../js
//     node agents.mjs [DATA_DIR]            (Node 24 or newer, default: data, about two hours)
//     node agents.mjs DATA_DIR agent        (only the searches that a model wrote, 5 minutes)

import {
  libreChat,
  openCode,
  piMcpAdapter,
  qwenCode,
  tanStack,
  tanStackWithToolcue,
} from "./others.mjs";
import { LANGUAGES, recorded, report, SENTENCES, withoutFillers, written } from "./shared.mjs";

const METHODS = {
  "OpenCode, `search()` of its code mode": openCode(5),
  "TanStack AI, `searchLazyTools()`": tanStack,
  "LibreChat, `performLocalSearch()`": libreChat(),
  "LibreChat without its cut": libreChat(0),
  "Qwen Code, `tool_search`": qwenCode,
  "Pi MCP adapter, `mcp({ search })`": piMcpAdapter,
  "TanStack AI with toolcue": tanStackWithToolcue,
};

await recorded(METHODS);
await written(METHODS);
if (process.argv[3] !== "agent") {
  await report(METHODS, "Test data", SENTENCES);
  await report(METHODS, "Without filler words", SENTENCES, withoutFillers);
  await report(METHODS, "Other languages", LANGUAGES);
}
