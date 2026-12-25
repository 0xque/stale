import ts from "typescript";
import {
  findNodeAtLocation,
  parseTree,
  type ParseError,
  type Node,
} from "jsonc-parser";
import { nearest, object } from "./data.js";
import { linkPath } from "./links.js";
import type { Claim, ClaimData, Span } from "./documents.js";
import { contract } from "./examples.js";
import type { Snapshot } from "./snapshot.js";

export function schemaExample(
  path: string,
  value: string,
  meta: string,
  locate: (start: number, end: number) => Span,
  add: (claim: ClaimData, span: Span, internal?: Claim["internal"]) => void,
) {
  const errors: ParseError[] = [];
  const root = parseTree(value, errors, { disallowComments: true });
  const explicit = /(?:^|\s)schema=["']?([^"'\s]+)/.exec(meta)?.[1];
  if (!root || errors.length || root.type !== "object") return false;
  const properties = root.children ?? [];
  const pointer = properties.find(
    (node) => node.children?.[0]?.value === "$schema",
  )?.children?.[1];
  const raw =
    explicit ??
    (pointer?.type === "string" ? String(pointer.value) : undefined);
  if (!raw || !/\.json$/i.test(raw) || /[:#?]/.test(raw)) return false;
  const scope = linkPath(path, raw);
  if (!scope) return false;
  let example: unknown;
  try {
    example = JSON.parse(value);
  } catch {
    return false;
  }
  if (object(example)) delete example.$schema;
  add(
    contract("schema.example-invalid", "example", scope),
    locate(root.offset, root.offset + 1),
    {
      example,
      exampleSpan(parts) {
        const node = findNodeAtLocation(root, parts);
        if (!node) return;
        const length =
          node.type === "array" || node.type === "object" ? 1 : node.length;
        return locate(node.offset, node.offset + length);
      },
    },
  );
  const visit = (node: Node, parts: string[]) => {
    if (node.type !== "object" || parts.length > 32) return;
    for (const property of node.children ?? []) {
      const [key, child] = property.children ?? [];
      if (
        !key ||
        !child ||
        key.value === "$schema" ||
        !/^[\w-]+$/.test(key.value)
      )
        continue;
      const nested = [...parts, key.value];
      add(
        contract("config.key-missing", nested.join("."), scope),
        locate(key.offset, key.offset + key.length),
      );
      visit(child, nested);
    }
  };
  visit(root, []);
  return true;
}

export function environmentSchema(snapshot: Snapshot, path: string) {
  const raw = snapshot.read(path);
  if (raw === undefined) return;
  const file = ts.createSourceFile(path, raw, ts.ScriptTarget.Latest, true);
  if (
    (file as ts.SourceFile & { parseDiagnostics: unknown[] }).parseDiagnostics
      .length
  )
    return;
  const bindings = new Set<string>();
  const declarations: Set<string>[] = [];
  for (const statement of file.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== "zod"
    )
      continue;
    const named = statement.importClause?.namedBindings;
    if (named && ts.isNamedImports(named))
      for (const elm of named.elements) {
        if ((elm.propertyName ?? elm.name).text === "z")
          bindings.add(elm.name.text);
      }
  }
  function visit(node: ts.Node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "parse" &&
      node.arguments[0]?.getText(file) === "process.env"
    ) {
      let expr = node.expression.expression;
      let strict = false;
      if (
        ts.isCallExpression(expr) &&
        ts.isPropertyAccessExpression(expr.expression) &&
        expr.expression.name.text === "strict"
      ) {
        strict = true;
        expr = expr.expression.expression;
      }
      if (
        !ts.isCallExpression(expr) ||
        !ts.isPropertyAccessExpression(expr.expression) ||
        !bindings.has(expr.expression.expression.getText(file)) ||
        expr.expression.name.text !== (strict ? "object" : "strictObject")
      )
        return;
      const shape = expr.arguments[0];
      if (!shape || !ts.isObjectLiteralExpression(shape)) return;
      const names = new Set<string>();
      for (const prop of shape.properties) {
        if (
          !ts.isPropertyAssignment(prop) ||
          !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))
        )
          return;
        names.add(prop.name.text);
      }
      declarations.push(names);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (declarations.length === 1) return declarations[0];
}

export function schemaPath(snapshot: Snapshot, document: string, env: boolean) {
  return nearest(
    snapshot,
    document,
    env
      ? ["env.schema.json", "config/env.schema.json", "src/env.ts", "env.ts"]
      : ["config.schema.json", "schema/config.schema.json"],
  );
}

const structural = new Set([
  "$schema",
  "$id",
  "$comment",
  "title",
  "description",
  "examples",
  "default",
  "deprecated",
  "readOnly",
  "writeOnly",
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "minimum",
  "maximum",
  "minItems",
  "maxItems",
  "minLength",
  "maxLength",
  "enum",
  "const",
]);
function supported(value: unknown): value is Record<string, unknown> {
  if (!object(value) || Object.keys(value).some((key) => !structural.has(key)))
    return false;
  if (value.properties !== undefined && !object(value.properties)) return false;
  if (
    value.additionalProperties !== undefined &&
    !object(value.additionalProperties) &&
    typeof value.additionalProperties !== "boolean"
  )
    return false;
  for (const key of ["minimum", "maximum"])
    if (value[key] !== undefined && !Number.isFinite(value[key])) return false;
  for (const key of ["minItems", "maxItems", "minLength", "maxLength"]) {
    const limit = value[key];
    if (
      limit !== undefined &&
      (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 0)
    )
      return false;
  }
  return true;
}

export function allowed(
  schema: unknown,
  property: string,
  positioned = false,
): boolean | undefined {
  const parts = property.split(".");
  for (const [index, key] of parts.entries()) {
    if (!supported(schema)) return;
    const props = schema.properties;
    if (!object(props) || !Object.hasOwn(props, key)) {
      if (positioned && index !== parts.length - 1) return;
      return schema.additionalProperties === false ? false : undefined;
    }
    schema = props[key];
  }
  return true;
}

type Location = (string | number)[];
// A deliberately bounded, non-executing subset. Unsupported vocabulary,
// references, regexes and composite schemas never count as a successful check.
export function validateExample(
  schema: unknown,
  value: unknown,
  parts: Location = [],
): true | Location | undefined {
  if (parts.length > 32) return;
  if (typeof schema === "boolean") return schema || parts;
  if (!supported(schema)) return;
  const type = Array.isArray(value)
    ? "array"
    : value === null
      ? "null"
      : typeof value;
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (
      !types.length ||
      types.some(
        (t) =>
          typeof t !== "string" ||
          ![
            "null",
            "boolean",
            "integer",
            "number",
            "string",
            "array",
            "object",
          ].includes(t),
      )
    )
      return;
    if (
      !types.includes(type) &&
      !(Number.isInteger(value) && types.includes("integer"))
    )
      return parts;
  }
  if (Object.hasOwn(schema, "const") || schema.enum !== undefined) {
    const choices = schema.enum ?? [schema.const];
    if (
      !Array.isArray(choices) ||
      !choices.length ||
      choices.some((v) => typeof v === "object" && v !== null)
    )
      return;
    if (!choices.includes(value)) return parts;
    if (schema.enum !== undefined && Object.hasOwn(schema, "const")) return;
  }
  if (
    typeof value === "number" &&
    ((typeof schema.minimum === "number" && value < schema.minimum) ||
      (typeof schema.maximum === "number" && value > schema.maximum))
  )
    return parts;
  if (typeof value === "string") {
    const n = [...value].length;
    if (
      (typeof schema.minLength === "number" && n < schema.minLength) ||
      (typeof schema.maxLength === "number" && n > schema.maxLength)
    )
      return parts;
  }
  if (Array.isArray(value)) {
    if (
      (typeof schema.minItems === "number" && value.length < schema.minItems) ||
      (typeof schema.maxItems === "number" && value.length > schema.maxItems)
    )
      return parts;
    if (schema.items !== undefined)
      for (const [i, entry] of value.entries()) {
        const result = validateExample(schema.items, entry, [...parts, i]);
        if (result !== true) return result;
      }
  }
  if (object(value)) {
    if (schema.required !== undefined) {
      if (
        !Array.isArray(schema.required) ||
        schema.required.some((key) => typeof key !== "string")
      )
        return;
      if (schema.required.some((key) => !Object.hasOwn(value, key)))
        return parts;
    }
    const props = schema.properties ?? {};
    if (!object(props)) return;
    let unknownKey = false;
    for (const [key, child] of Object.entries(value)) {
      const nested = [...parts, key];
      if (!Object.hasOwn(props, key)) {
        // A simple, unknown object key has its own config.key-missing
        // diagnostic. Array contents need an example-level diagnostic.
        const extra = schema.additionalProperties;
        if (
          extra === false &&
          nested.every(
            (part) => typeof part === "string" && /^[\w-]+$/.test(part),
          )
        ) {
          unknownKey = true;
          continue;
        }
        if (extra === undefined || extra === true) continue;
        const result = validateExample(extra, child, nested);
        if (result !== true) return result;
        continue;
      }
      const result = validateExample(props[key], child, nested);
      if (result !== true) return result;
    }
    if (unknownKey) return;
  }
  return true;
}
