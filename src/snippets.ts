import { linkPath } from "./links.js";
import type { ClaimData, Span } from "./documents.js";
import type { Snapshot } from "./snapshot.js";

// Line numbers in a documentation include are one based. Endpoints are inclusive.
export function snippet(
  value: string,
  document: string,
  span: Span,
  add: (data: ClaimData, span: Span) => void,
) {
  const match =
    /^(?:<<<\s+|<!--\s*@include:\s*)([^\s#{}<>]+)(?:#([\w.-]+))?(?:\{([\d,-]+)(?:\s+[^{}]*)?\})?(?:\s*-->)?\s*$/.exec(
      value.trim(),
    );
  if (!match) return;
  const [, raw, region, range] = match;
  if (!raw || /^(?:[a-z]+:|\/|~)/i.test(raw)) return;
  const target = raw.startsWith("@/")
    ? linkPath("index.md", raw.slice(2))
    : linkPath(document, raw);
  if (!target) return;
  add({ kind: "file-link", mode: "snippet", target }, span);
  if (region) add({ kind: "snippet", target, region }, span);
  if (range)
    add(
      {
        kind: "snippet",
        target,
        range,
        include: value.trim().startsWith("<!--"),
      },
      span,
    );
}

export function snippetIndex(snapshot: Snapshot) {
  const cache = new Map<
    string,
    { lines: number; regions: Map<string, number> } | undefined
  >();
  return (path: string) => {
    if (cache.has(path)) return cache.get(path);
    const raw = snapshot.read(path);
    if (raw === undefined) {
      cache.set(path, undefined);
      return;
    }
    const lines = raw.split(/\r\n?|\n/);
    if (!lines.at(-1)) lines.pop();
    const regions = new Map<string, number>();
    const stack: { name: string; line: number }[] = [];
    for (const [i, line] of lines.entries()) {
      const token =
        /^\s*(?:\/\/|\/\*+|<!--|#|--|;|')?\s*#?(end)?region(?:\s+([\w.-]+))?\s*(?:\*\/|-->)?\s*$/i.exec(
          line,
        );
      if (!token) continue;
      if (!token[1]) stack.push({ name: token[2] ?? "", line: i + 1 });
      else {
        const open = stack.pop();
        if (open?.name && (!token[2] || open.name === token[2]))
          regions.set(open.name, open.line);
      }
    }
    const index = { lines: lines.length, regions };
    cache.set(path, index);
    return index;
  };
}

export function validRange(range: string, lines: number, include = false) {
  if (include) {
    const match = /^(\d*),(\d*)$/.exec(range);
    if (!match) return;
    const start = match[1] ? Number(match[1]) : 1;
    const end = match[2] ? Number(match[2]) : lines;
    return start >= 1 && end >= start && end <= lines;
  }
  const parts = range.split(",");
  if (!parts.every((part) => /^\d+(?:-\d+)?$/.test(part))) return;
  return parts.every((part) => {
    const [start = 0, end = start] = part.split("-").map(Number);
    return start >= 1 && end >= start && end <= lines;
  });
}
