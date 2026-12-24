export interface Param {
  readonly name: string;
  readonly description: string;
  readonly values: readonly string[];
}

export interface Tool {
  readonly name: string;
  readonly server: string;
  readonly title: string;
  readonly description: string;
  readonly params: readonly Param[];
}

type Json = Readonly<Record<string, unknown>>;

const MAX_DEPTH = 16;

/** An object can contain itself, unlike JSON text. Real tools have up to about a hundred parts. */
const MAX_PARTS = 10_000;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const textOf = (object: Json, key: string) =>
  typeof object[key] === "string" ? (object[key] as string) : undefined;

const first = (object: Json, keys: readonly string[]) =>
  keys.map((key) => object[key]).find((value) => value !== undefined);

/** Reads tools in the MCP, OpenAI, Anthropic or Gemini format. */
export function read(server: string, value: unknown): Tool[] {
  const found: Tool[] = [];
  collect(server, value, found, 0);
  return found;
}

function collect(server: string, value: unknown, found: Tool[], depth: number): void {
  if (Array.isArray(value) && depth <= MAX_DEPTH) {
    for (const item of value) collect(server, item, found, depth + 1);
    return;
  }
  if (!isObject(value) || depth > MAX_DEPTH) {
    throw new TypeError("expected a tool or a list of tools");
  }
  const group = first(value, ["tools", "functionDeclarations", "function_declarations"]);
  if (group !== undefined) {
    const space = value.type === "namespace" ? textOf(value, "name") : undefined;
    return collect(space ?? server, group, found, depth + 1);
  }
  for (const key of ["result", "function"]) {
    if (isObject(value[key])) return collect(server, value[key], found, depth + 1);
  }
  found.push(tool(server, value, found.length));
}

function tool(server: string, value: Json, position: number): Tool {
  const name = textOf(value, "name");
  if (!name) throw new TypeError(`the tool at position ${position} has no name`);
  const noted = isObject(value.annotations) ? textOf(value.annotations, "title") : undefined;
  const schemas = ["inputSchema", "input_schema", "parameters", "parametersJsonSchema"];
  return {
    name,
    server,
    title: textOf(value, "title") ?? noted ?? "",
    description: textOf(value, "description") ?? "",
    params: paramsOf(first(value, schemas)),
  };
}

function paramsOf(schema: unknown): Param[] {
  const params: Param[] = [];
  let left = MAX_PARTS;
  const isPart = (value: unknown, depth: number): value is Json =>
    isObject(value) && depth <= MAX_DEPTH && left-- > 0;

  const visit = (schema: unknown, depth: number) => {
    if (!isPart(schema, depth)) return;
    for (const [name, value] of entries(schema.properties)) {
      const description = isObject(value) ? (textOf(value, "description") ?? "") : "";
      params.push({ name, description, values: allowedValues(value, depth) });
      visit(value, depth + 1);
    }
    for (const inner of nested(schema)) visit(inner, depth + 1);
    for (const shared of [schema.$defs, schema.definitions]) {
      for (const [name, value] of entries(shared)) {
        const values = allowedValues(value, depth);
        if (values.length > 0) params.push({ name, description: "", values });
        visit(value, depth + 1);
      }
    }
  };
  const allowedValues = (schema: unknown, depth: number): string[] => {
    if (!isPart(schema, depth)) return [];
    const listed = Array.isArray(schema.enum) ? schema.enum : [];
    return [...listed, schema.const]
      .filter((value): value is string => typeof value === "string")
      .concat(nested(schema).flatMap((inner) => allowedValues(inner, depth + 1)));
  };
  visit(schema, 0);
  return params;
}

const entries = (value: unknown) => (isObject(value) ? Object.entries(value) : []);

const nested = (schema: Json): unknown[] => [
  ...[schema.anyOf, schema.oneOf, schema.allOf, schema.prefixItems].filter(Array.isArray).flat(),
  schema.items,
  schema.additionalProperties,
];
