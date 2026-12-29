// What the tool searches of 18 agents and frameworks find, for `tasks.py`.
//
//     (cd js && npm ci && npm run build)
//     node benchmark/tasks.mjs < {"tools": [...], "texts": [...]}
//
// Prints the names of the first five tools for each text, by the name of the search.

import { readFileSync } from "node:fs";

const { SEARCHES } = await import("../js/dist/check/searches.js");
const { tools, texts } = JSON.parse(readFileSync(0, "utf8"));
const own = tools.map(({ name, description, schema }) => ({
  server: "",
  name,
  title: "",
  description,
  schema,
  instructions: "",
}));
const found = SEARCHES.map(({ name, over }) => {
  const search = over(own);
  return [
    name,
    texts.map((text) =>
      search(text)
        .slice(0, 5)
        .map((at) => tools[at].name),
    ),
  ];
});
console.log(JSON.stringify(Object.fromEntries(found)));
