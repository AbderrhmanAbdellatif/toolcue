import { Index } from "./index.js";
import { indexOf, KEPT, type Tools } from "./kept.js";

/** How many lessons are kept. An index keeps fewer for each tool. */
const MOST = 10_000;

/** An index, and the servers that have a tool of a name. */
interface Kept {
  readonly index: Index;
  readonly servers: ReadonlyMap<string, readonly string[]>;
}

/** What an integration learned, and indexes of its own that know it. */
export class Learner {
  #lessons: [request: string, name: string][] = [];
  #indexes = new Map<string, Kept>();

  /**
   * Learns that the tool of this name answered a request, for the searches to come.
   *
   * See `Index.learn`. `lessons` finds the requests and names in a finished chat.
   */
  learn(request: string, name: string): void {
    this.#lessons.push([request, name]);
    if (this.#lessons.length > 2 * MOST) this.#lessons.splice(0, MOST);
    for (const kept of this.#indexes.values()) teach(kept, request, name);
  }

  /** The index of these tools, with what was learned. */
  indexOf(tools: Tools): Index {
    if (this.#lessons.length === 0) return indexOf(tools);
    const key = JSON.stringify(tools);
    const kept = this.#indexes.get(key) ?? this.#make(tools);
    this.#indexes.delete(key);
    this.#indexes.set(key, kept);
    if (this.#indexes.size > KEPT) this.#indexes.delete(this.#indexes.keys().next().value!);
    return kept.index;
  }

  #make(tools: Tools): Kept {
    const index = new Index();
    const servers = new Map<string, string[]>();
    for (const [server, tool] of tools) {
      index.add(tool, server);
      const { name } = tool as { readonly name: string };
      servers.set(name, [...(servers.get(name) ?? []), server]);
    }
    const kept = { index, servers };
    for (const [request, name] of this.#lessons.slice(-MOST)) teach(kept, request, name);
    return kept;
  }
}

function teach({ index, servers }: Kept, request: string, name: string): void {
  for (const server of servers.get(name) ?? []) index.learn(request, name, server);
}
