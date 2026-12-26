import type { Index } from "./index.js";
import { indexOf, Shelf, type Tools } from "./kept.js";

/** How many lessons are kept. An index keeps fewer for each tool. */
const MOST = 10_000;

/** What an integration learned, and indexes of its own that know it. */
export class Learner {
  #lessons: [request: string, name: string][] = [];
  #shelf = new Shelf((kept) => {
    for (const [request, name] of this.#lessons.slice(-MOST)) kept.learn(request, name);
  });

  /**
   * Learns that the tool of this name answered a request, for the searches to come.
   *
   * See `Index.learn`. `lessons` finds the requests and names in a finished chat.
   */
  learn(request: string, name: string): void {
    this.#lessons.push([request, name]);
    if (this.#lessons.length > 2 * MOST) this.#lessons.splice(0, MOST);
    for (const kept of this.#shelf.kept) kept.learn(request, name);
  }

  /** The index of these tools, with what was learned. */
  indexOf(tools: Tools): Index {
    return this.#lessons.length === 0 ? indexOf(tools) : this.#shelf.indexOf(tools);
  }
}
