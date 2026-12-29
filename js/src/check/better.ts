import { isPlainName, VALUES, type Schema } from "./searches.js";

/** OpenAI's API refused longer descriptions for years, and other providers may still do. */
const LONG = 1024;

const isObject = (value: unknown): value is Schema =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const wordsOf = (text: string) =>
  ` ${(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).join(" ")} `;

/**
 * A description with a line that has as many of the texts as fit. It follows the first paragraph,
 * because some clients cut long descriptions at the end.
 */
function withLine(description: string, start: string, texts: readonly string[]): string {
  const text = description.trimEnd();
  const paragraph = /\n[^\S\n]*\n/.exec(text)?.index ?? text.length;
  let better = description;
  for (let many = 1; many <= texts.length; many++) {
    const line = `${start}: ${texts.slice(0, many).join("; ")}.`;
    const first = [text.slice(0, paragraph), line].filter(Boolean).join("\n");
    if (text.length <= LONG && first.length + text.length - paragraph > LONG) break;
    better = first + text.slice(paragraph);
  }
  return better;
}

/** A description with searches for its tool as examples. */
export function withExamples(description: string, searches: readonly string[]): string {
  const known = wordsOf(description);
  const others = searches.filter((search) => !known.includes(wordsOf(search)));
  return withLine(
    description,
    "For example",
    others.map((search) => search.trim()),
  );
}

/** A description that says how to call the tool so that it does not fail as before. */
export const withHints = (description: string, hints: readonly string[]): string =>
  withLine(description, "Learned from calls that failed", hints);

/**
 * A schema without the parameters whose names make some agents leave out the whole tool. It allows
 * other parameters instead, and its description says what these take. The server still checks them.
 */
export function withPlainNames(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withPlainNames);
  if (!isObject(schema)) return schema;
  const own = Object.fromEntries(
    Object.entries(schema).map(([key, value]) => {
      if (VALUES.includes(key)) return [key, value];
      if (key !== "properties" || !isObject(value)) return [key, withPlainNames(value)];
      const properties = Object.entries(value).filter(([name]) => isPlainName(name));
      return [key, Object.fromEntries(properties.map(([name, of]) => [name, withPlainNames(of)]))];
    }),
  );
  const fields = isObject(schema.properties) ? Object.entries(schema.properties) : [];
  const odd = fields.filter(([name]) => !isPlainName(name));
  if (odd.length === 0) return own;
  const { additionalProperties: _, required, ...rest } = own;
  const needed = Array.isArray(required) ? required.filter(isPlainName) : [];
  const about = odd.map(([name, value]) => `"${name}": ${JSON.stringify(value)}`).join(", ");
  return {
    ...rest,
    ...(needed.length > 0 && { required: needed }),
    description: `${rest.description ?? ""} It also takes these, as JSON Schema: ${about}`.trim(),
  };
}
