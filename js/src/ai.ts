import { Learner } from "./learner.js";

/** More than the AI SDK takes, so that its `maxResults` alone decides. */
const DEPTH = 100;

/**
 * Ranks the deferred tools of the AI SDK, for `toolSearch({ search })`.
 *
 * ```ts
 * import { toolSearch } from "ai";
 * import { HOW_TO_SEARCH } from "toolcue";
 * import { search } from "toolcue/ai";
 *
 * const description = `Finds more tools and loads them for your next step. ${HOW_TO_SEARCH}`;
 * const tools = { search: { ...toolSearch({ search }), description }, ...deferredTools };
 * ```
 */
export const search: Search = searchWith(new Learner());

/** What the AI SDK calls with a search of the model and the deferred tools. */
type Search = (options: {
  query: string;
  tools: { name: string; description?: string }[];
}) => string[];

/**
 * A `search` that can learn.
 *
 * Give `learn` what `lessons` finds in the messages of a run, and later searches get better:
 *
 * ```ts
 * import { generateText, isStepCount, toolSearch } from "ai";
 * import { lessons } from "toolcue";
 * import { createSearch } from "toolcue/ai";
 *
 * const search = createSearch();
 * const tools = { search: toolSearch({ search }), ...deferredTools };
 *
 * const stopWhen = isStepCount(10);
 * const { responseMessages } = await generateText({ model, tools, stopWhen, prompt });
 * for (const [request, name] of lessons(responseMessages, "search")) search.learn(request, name);
 * ```
 */
export function createSearch(): Search & Pick<Learner, "learn"> {
  const learner = new Learner();
  const learn = (request: string, name: string) => learner.learn(request, name);
  return Object.assign(searchWith(learner), { learn });
}

function searchWith(learner: Learner): Search {
  return ({ query, tools }) => {
    const index = learner.indexOf(tools.map((tool) => ["", tool]));
    return index.searchAll(query, DEPTH).map((hit) => hit.name);
  };
}
