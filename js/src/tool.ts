export interface Param {
  readonly name: string;
  readonly description: string;
  readonly values: readonly string[];
  /** Whether every call must give it. */
  readonly required: boolean;
  /** A choice between fixed values, or yes and no. */
  readonly fixed: boolean;
  /** Part of another parameter. */
  readonly nested: boolean;
}

export interface Tool {
  readonly name: string;
  readonly server: string;
  readonly title: string;
  readonly description: string;
  readonly params: readonly Param[];
  /** The schema of the result. */
  readonly result: unknown;
}

/** A field of a result, and the names of the fields around it, nearest first. */
export interface ResultField {
  readonly name: string;
  readonly isList: boolean;
  readonly parents: readonly string[];
}

type Json = Readonly<Record<string, unknown>>;

const MAX_DEPTH = 16;

/** An object can contain itself, unlike JSON text. Real tools have up to about a hundred parts. */
const MAX_PARTS = 10_000;
const MAX_RESULT_DEPTH = 8;
const MAX_RESULT_PARTS = 1000;
const MAX_ALTERNATIVES = 100;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const textOf = (object: Json, key: string) =>
  typeof object[key] === "string" ? (object[key] as string) : undefined;

const first = (object: Json, keys: readonly string[]) =>
  keys.map((key) => object[key]).find((value) => value !== undefined);

/** Reads tools in the MCP, OpenAI, Anthropic or Gemini format. */
export function read(server: string, value: unknown): Tool[] {
  if (typeof server !== "string") throw new TypeError("the name of the server is not a text");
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
    result: first(value, ["outputSchema", "output_schema"]),
  };
}

function paramsOf(root: unknown): Param[] {
  const top = argumentsOf(root);
  const params: Param[] = [];
  let left = MAX_PARTS;
  const isPart = (value: unknown, depth: number): value is Json =>
    isObject(value) && depth <= MAX_DEPTH && left-- > 0;

  const visit = (schema: unknown, depth: number) => {
    if (!isPart(schema, depth)) return;
    const fields = entries(schema.properties);
    const needed = fields.length > 0 && Array.isArray(schema.required) ? schema.required : [];
    const required = new Set(needed);
    for (const [name, value] of fields) {
      const values = allowedValues(value, depth);
      params.push({
        name,
        description: isObject(value) ? (textOf(value, "description") ?? "") : "",
        values,
        required: required.has(name),
        fixed: values.length > 0 || isFixed(referred(root, value)),
        nested: schema !== top,
      });
      visit(value, depth + 1);
    }
    for (const inner of nested(schema)) visit(inner, depth + 1);
    for (const shared of [schema.$defs, schema.definitions]) {
      for (const [name, value] of entries(shared)) {
        const values = allowedValues(value, depth);
        if (values.length > 0) {
          const about = { required: false, fixed: false, nested: true };
          params.push({ name, description: "", values, ...about });
        }
        visit(value, depth + 1);
      }
    }
  };
  const allowedValues = (schema: unknown, depth: number): string[] => {
    if (!isPart(schema, depth)) return [];
    const listed: unknown[] = Array.isArray(schema.enum) ? schema.enum : [];
    const own = "const" in schema ? [...listed, schema.const] : listed;
    const texts = own.filter((value): value is string => typeof value === "string");
    const others = nested(schema);
    return others.length > 0
      ? texts.concat(others.flatMap((inner) => allowedValues(inner, depth + 1)))
      : texts;
  };
  visit(root, 0);
  return params;
}

/**
 * The object whose fields a call gives: the schema itself, or the one object that it asks
 * for, as tools do that take a single Pydantic model.
 */
function argumentsOf(root: unknown): unknown {
  let top = referred(root, root);
  for (let step = 0; step < MAX_DEPTH; step++) {
    const fields = fieldsOf(top);
    if (fields.length !== 1) break;
    const only = referred(root, fields[0]![1]);
    if (fieldsOf(only).length === 0) break;
    top = only;
  }
  return top;
}

/** The fields of a result that a schema describes. */
export function resultFields(root: unknown): ResultField[] {
  const found: ResultField[] = [];
  let left = MAX_RESULT_PARTS;
  const visit = (part: unknown, parents: readonly string[], depth: number) => {
    if (part === undefined || left === 0) return;
    left -= 1;
    if (depth > MAX_RESULT_DEPTH) return;
    const schema = referred(root, part);
    if (!isObject(schema)) return;
    for (const inner of nested(schema)) visit(inner, parents, depth + 1);
    for (const [name, value] of entries(schema.properties)) {
      if (left === 0) return;
      found.push({ name, isList: isList(referred(root, value)), parents });
      visit(value, [name, ...parents], depth + 1);
    }
  };
  visit(root, [], 0);
  return found;
}

/** The shared definition that a `$ref` points at, or the schema itself. */
function referred(root: unknown, schema: unknown): unknown {
  const place = isObject(schema) ? textOf(schema, "$ref") : undefined;
  if (place !== "#" && !place?.startsWith("#/")) return schema;
  let at = root;
  for (const key of place.split("/").slice(1)) {
    const name = key.replaceAll("~1", "/").replaceAll("~0", "~");
    if (typeof at !== "object" || at === null || !Object.hasOwn(at, name)) return schema;
    at = (at as Json)[name];
  }
  return at;
}

/** Whether a value can only be one of a few, or yes or no. */
const isFixed = (schema: unknown) =>
  isObject(schema) && ("enum" in schema || "const" in schema || isA(schema, "boolean"));

const isList = (schema: unknown) => isObject(schema) && ("items" in schema || isA(schema, "array"));

/** Whether a value may have this JSON type. */
function isA(schema: Json, type: string): boolean {
  const first = (list: unknown[]) => list.slice(0, MAX_ALTERNATIVES);
  const own = Array.isArray(schema.type) ? first(schema.type) : [schema.type];
  const others = first([schema.anyOf, schema.oneOf].filter(Array.isArray).flatMap(first));
  return own.includes(type) || others.some((other) => isObject(other) && other.type === type);
}

const entries = (value: unknown) => (isObject(value) ? Object.entries(value) : []);

const fieldsOf = (schema: unknown) => (isObject(schema) ? entries(schema.properties) : []);

function nested(schema: Json): unknown[] {
  const found: unknown[] = [];
  for (const several of [schema.anyOf, schema.oneOf, schema.allOf, schema.prefixItems]) {
    if (Array.isArray(several)) for (const one of several) found.push(one);
  }
  for (const one of [schema.items, schema.additionalProperties]) if (isObject(one)) found.push(one);
  return found;
}
