import { posix } from "node:path";
import { parseDocument } from "yaml";
import { type Snapshot } from "./snapshot.js";

export const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function parsedJson(text: string | undefined) {
  if (text === undefined) return;
  try {
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
    return object(value) ? value : undefined;
  } catch {
    return;
  }
}

// A literal mapping is authoritative only if it has unique keys and no
// interpolation through aliases or custom tags. Never expand external files.
export function literalYaml(text: string) {
  try {
    const document = parseDocument(text, {
      schema: "core",
      strict: true,
      prettyErrors: false,
    });
    if (document.errors.length || document.warnings.length) return;
    const value: unknown = document.toJS({ maxAliasCount: 0 });
    return {
      value,
      offset: (path: (string | number)[]) => {
        const node = document.getIn(path, true) as
          { range?: number[] } | undefined;
        return node?.range?.[0];
      },
    };
  } catch {
    return;
  }
}

export function metadata(snapshot: Snapshot) {
  const cache = new Map<string, Record<string, unknown> | undefined>();
  return (path: string) => {
    if (!cache.has(path)) {
      const raw = snapshot.read(path);
      const obj = path.endsWith(".json")
        ? parsedJson(raw)
        : raw === undefined
          ? undefined
          : literalYaml(raw)?.value;
      cache.set(path, object(obj) ? obj : undefined);
    }
    return cache.get(path);
  };
}

// Use only the nearest directory with one unambiguous source of truth.
export function nearest(snapshot: Snapshot, doc: string, names: string[]) {
  for (let dir = posix.dirname(doc); ; dir = posix.dirname(dir)) {
    const choices = names
      .map((name) => posix.join(dir, name))
      .filter((path) => snapshot.entries.has(path));
    if (choices.length) return choices.length === 1 ? choices[0] : undefined;
    if (dir === ".") return;
  }
}
