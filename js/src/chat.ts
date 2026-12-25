/** A search in a chat, or a message of the user, and what it showed. */
interface Search {
  readonly request: string;
  /** The answer to the search. A message of the user has none, and fits any tool. */
  readonly answer: string | undefined;
}

type Fields = Record<string, unknown>;

/** Fields that hold a call or a result: of the Bedrock Converse API, and of the Gemini API. */
const HOLDERS = {
  toolUse: "tool_use",
  toolResult: "tool_result",
  functionCall: "function_call",
  function_call: "function_call",
  functionResponse: "tool_result",
  function_response: "tool_result",
};
const CALLS = new Set(["tool_use", "function_call", "function", "tool-call", "toolUseBlock"]);
const RESULTS = new Set([
  "tool_result",
  "function_call_output",
  "tool",
  "tool-result",
  "toolResultBlock",
]);

/**
 * The requests in a chat and the tools that answered them, to give to `Index.learn`.
 *
 * `search` is the name of the tool that the model searches with. The requests are then its
 * searches. The latest search that showed a tool gets the credit when a call of this tool did
 * not fail, also when the call went through a tool that takes the name of another one.
 * Searches right before it that led to no call count as first tries of the same request, so
 * that their words find the tool next time.
 *
 * Without `search`, the requests are the messages of the user, each with the tools that were
 * called before the next one.
 *
 * When a chat goes on, give only its new messages: what is read again counts again.
 *
 * The messages can be those of the Anthropic, OpenAI, Gemini and Bedrock Converse APIs, of the
 * AI SDK, of Strands Agents and of TanStack AI, or the events of Google ADK.
 */
export function lessons(
  messages: readonly object[],
  search?: string,
): [request: string, name: string][] {
  const steps = [...stepsOf(messages, search)];
  const uses: [place: number, name: string][] = [];
  steps.forEach((step, at) => {
    if (isSearch(step)) return;
    for (const name of step) {
      const place = steps.slice(0, at).findLastIndex((s) => isSearch(s) && shows(s, name));
      if (place >= 0) uses.push([place, name]);
    }
  });
  const used = new Set(uses.map(([place]) => place));
  const found = new Map<string, [string, string]>();
  const credit = (place: number, name: string) => {
    const { request } = steps[place] as Search;
    if (request) found.set(JSON.stringify([request, name]), [request, name]);
  };
  for (const [place, name] of uses) {
    credit(place, name);
    const isTry = (at: number) => at >= 0 && isSearch(steps[at]!) && !used.has(at);
    for (let at = place - 1; search && isTry(at); at--) credit(at, name);
  }
  return [...found.values()];
}

const isSearch = (step: Search | string[]): step is Search => !Array.isArray(step);

/** The searches of a chat, and the names in the calls that did not fail. */
function* stepsOf(messages: readonly object[], search?: string): Generator<Search | string[]> {
  const calls = new Map<unknown, { readonly name: unknown; readonly input: unknown }>();
  for (const event of messages as readonly Fields[]) {
    // Google ADK has the message of Gemini inside of an event.
    const inner = event["content"] as Fields | null | undefined;
    const message = inner?.["parts"] ? inner : event;
    const content = message["content"] ?? message["parts"];
    const request = textOf(content);
    const isUser = message["role"] === "user";
    if (search === undefined && isUser && request) yield { request, answer: undefined };

    // Some formats have a message for each call and result, others put them into the content.
    const calling = listOf(message["tool_calls"] ?? message["toolCalls"]);
    const parts = [message, ...listOf(content).map(unwrapped), ...calling];
    for (const part of parts) {
      const kind = String(part["type"] ?? part["role"]);
      if (CALLS.has(kind)) {
        const call = (part["function"] ?? part) as Fields;
        const name = call["name"] ?? call["toolName"];
        const input = call["input"] ?? call["arguments"] ?? call["args"];
        const id = part["call_id"] ?? part["toolCallId"] ?? part["toolUseId"] ?? part["id"];
        calls.set(id ?? name, { name, input });
      } else if (RESULTS.has(kind)) {
        const id =
          part["tool_use_id"] ??
          part["call_id"] ??
          part["tool_call_id"] ??
          part["toolCallId"] ??
          part["toolUseId"] ??
          part["id"] ??
          part["name"];
        const call = calls.get(id);
        if (!call) continue;
        calls.delete(id);
        const answer = part["content"] ?? part["output"] ?? part["response"];
        const input = parsed(call.input);
        if (call.name === search) {
          // In JSON, a line ends with an escaped "n", which must not stick to the next name.
          const shown = (JSON.stringify(answer) ?? "").replace(/\\[nrt]/g, " ");
          yield { request: stringsIn(input).join(" "), answer: shown };
        } else if (!failed(part)) {
          const inner = search && (input as Fields | null | undefined)?.["name"];
          yield [call.name, inner].filter((name) => typeof name === "string");
        }
      }
    }
  }
}

/** Whether the answer to a search names the tool. */
function shows({ answer }: Search, name: string): boolean {
  if (answer === undefined) return true;
  const own = name.replace(/[^\w-]/g, "\\$&");
  return new RegExp(`(?<![\\w-])${own}(?![\\w-])`).test(answer);
}

const listOf = (value: unknown): Fields[] =>
  Array.isArray(value) ? value.filter((part) => typeof part === "object" && part !== null) : [];

/** The text of a message, without the results of tools. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content.trim();
  const texts = listOf(content).map((part) => part["text"]);
  return texts
    .filter((text) => typeof text === "string")
    .join(" ")
    .trim();
}

function unwrapped(part: Fields): Fields {
  const held = Object.entries(HOLDERS).find(([field]) => part[field]);
  return held ? { ...(part[held[0]] as Fields), type: held[1] } : part;
}

/** The AI SDK marks an error in the type of the output, such as `error-text`. */
function failed(result: Fields): boolean {
  const type = (result["output"] as Fields | null | undefined)?.["type"];
  const isError = typeof type === "string" && /^(error|execution-denied)/.test(type);
  const error = (result["response"] as Fields | null | undefined)?.["error"] ?? result["error"];
  return isError || Boolean(result["is_error"] || error) || result["status"] === "error";
}

/** The input of a call, which some formats keep as JSON. */
function parsed(input: unknown): unknown {
  if (typeof input !== "string") return input;
  try {
    return JSON.parse(input);
  } catch {
    return input;
  }
}

function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value !== "object" || value === null) return [];
  return Object.values(value).flatMap(stringsIn);
}
