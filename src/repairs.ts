import { createHash, randomUUID } from "node:crypto";
import {
  lstatSync,
  realpathSync,
  renameSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  chmodSync,
} from "node:fs";
import { dirname, join, posix } from "node:path";
import { createTwoFilesPatch, FILE_HEADERS_ONLY } from "diff";
import { linkPath } from "./links.js";
import type { Analysis, Finding } from "./engine.js";
import { safe } from "./report.js";
import {
  fileMarker,
  generatedPath,
  protectedPath,
  safePath,
  type Snapshot,
} from "./snapshot.js";

export type Repair = {
  path: string;
  digest: string;
  targets?: { path: string; marker: string }[];
  lines: { line: number; before: string; after: string }[];
  patch: string;
};
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

// A disappearance and an addition with equal bytes are useful evidence only
// when there is a unique pairing. A partial inventory cannot prove uniqueness.
function exactMoves(base: Snapshot, head: Snapshot) {
  const algorithm = base.id.length === 40 ? "sha1" : "sha256";
  const delta = (from: Snapshot, to: Snapshot) => {
    const files = from.files.filter(
      (path) =>
        from.isRegular(path) && !generatedPath(path) && !to.entries.has(path),
    );
    if (files.length > 2000) return;
    const byId = new Map<string, string | undefined>();
    for (const path of files) {
      const id = from.blobId(path, algorithm);
      if (!id) return;
      byId.set(id, byId.has(id) ? undefined : path);
    }
    return byId;
  };
  const removed = delta(base, head);
  const added = removed?.size ? delta(head, base) : undefined;
  const moves = new Map<string, string>();
  if (removed && added)
    for (const [id, from] of removed) {
      const to = added.get(id);
      if (from && to) moves.set(from, to);
    }
  return moves;
}

function relativeUrl(doc: string, target: string, original: string) {
  const relative = posix.relative(posix.dirname(doc), target);
  const encoded = relative
    .split("/")
    .map((part) =>
      encodeURIComponent(part).replace(
        /[!'()*]/g,
        (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
      ),
    )
    .join("/");
  return original.startsWith("./") && !encoded.startsWith("../")
    ? "./" + encoded
    : encoded;
}
type Edit = {
  target: string;
  start: number;
  end: number;
  before: string;
  after: string;
  line: number;
};
function safePatch(text: string) {
  return text
    .split(/\r?\n/)
    .every(
      (line) => safe(line.replaceAll("\t", " ")) === line.replaceAll("\t", " "),
    );
}

export function planRepairs(
  head: Snapshot,
  analysis: Analysis,
  findings: Finding[],
  base?: Snapshot,
) {
  const active = new Set(
    findings
      .filter((f) => f.classification === "confirmed")
      .map((f) => f.claim.span),
  );
  const changes = new Map<string, Map<number, Edit>>();
  let moves: Map<string, string> | undefined;
  for (const { claim, result } of analysis.results) {
    if (
      claim.kind !== "file-link" ||
      !active.has(claim.span) ||
      result.state !== "invalid" ||
      claim.fragment ||
      claim.target.startsWith("/")
    )
      continue;
    const { destination: span, fragment } = claim.internal ?? {};
    if (
      !span ||
      span.startLine !== span.endLine ||
      !safePatch(span.path) ||
      /[\t"\r\n]/.test(span.path)
    )
      continue;
    const inline = claim.mode === "path";
    const source = inline ? claim.target : linkPath(span.path, claim.target);
    if (!source || head.lookup(source) !== "absent") continue;
    let target = result.replacement;
    if (base?.isRegular(source)) {
      const moved = (moves ??= exactMoves(base, head)).get(source);
      if (target && target !== moved) continue;
      target = moved;
    }
    if (!target || !head.isRegular(target)) continue;
    if (fragment) {
      try {
        if (!analysis.headings.get(target)?.has(decodeURIComponent(fragment)))
          continue;
      } catch {
        continue;
      }
    }
    const after = inline
      ? target
      : relativeUrl(span.path, target, claim.target);
    if (
      inline
        ? !/^(?:[\w.-]+\/)+[\w.-]+\.[\w-]+$/.test(target)
        : linkPath(span.path, after) !== target
    )
      continue;
    const edits = changes.get(span.path) ?? new Map<number, Edit>();
    edits.set(span.startOffset, {
      target,
      start: span.startOffset,
      end: span.endOffset,
      line: span.startLine,
      before: claim.target,
      after,
    });
    changes.set(span.path, edits);
  }
  const repairs: Repair[] = [];
  let size = 0;
  for (const [path, edits] of changes) {
    const text = head.read(path);
    if (text === undefined || edits.size > 500) continue;
    let updated = text;
    let last = text.length;
    for (const edit of [...edits.values()].sort((a, b) => b.start - a.start)) {
      if (edit.end > last || text.slice(edit.start, edit.end) !== edit.before)
        throw new Error("Inconsistent link source range.");
      updated =
        updated.slice(0, edit.start) + edit.after + updated.slice(edit.end);
      last = edit.start;
    }
    const patch = createTwoFilesPatch(
      "a/" + path,
      "b/" + path,
      text,
      updated,
      undefined,
      undefined,
      { context: 3, headerOptions: FILE_HEADERS_ONLY, maxEditLength: 1200 },
    );
    if (
      !patch ||
      !safePatch(patch) ||
      (size += Buffer.byteLength(patch)) > 512 * 1024
    )
      continue;
    const original = text.split(/\r\n?|\n/);
    const revised = updated.split(/\r\n?|\n/);
    const lines = [...new Set([...edits.values()].map((edit) => edit.line))]
      .sort((a, b) => a - b)
      .map((line) => ({
        line,
        before: original[line - 1]!,
        after: revised[line - 1]!,
      }));
    let targets: Repair["targets"];
    if (head.kind === "worktree" || head.kind === "directory") {
      targets = [];
      for (const target of new Set([...edits.values()].map((e) => e.target))) {
        const marker = fileMarker(head.root, target);
        if (!marker)
          throw new Error("A repair target changed during analysis.");
        targets.push({ path: target, marker });
      }
    }
    repairs.push({
      path,
      digest: hash(text),
      lines,
      patch,
      ...(targets ? { targets } : {}),
    });
  }
  return repairs;
}

function original(root: string, repair: Repair) {
  const { path, digest } = repair;
  if (
    !safePath(path) ||
    protectedPath(path) ||
    generatedPath(path) ||
    !/\.mdx?$/i.test(path)
  )
    throw new Error("Invalid repair path.");
  const file = join(root, path);
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || realpathSync(file) !== file)
    throw new Error("Repair requires a regular file without links.");
  const text = readFileSync(file, "utf8");
  if (hash(text) !== digest)
    throw new Error("A document changed after analysis. Run fix again.");
  return { file, text, mode: stat.mode & 0o777 };
}

export function applyRepairs(root: string, repairs: Repair[]) {
  // Verify the entire plan before touching any document. Stage sibling files
  // with exclusive creation, then recheck each original before atomic rename.
  const canonical = realpathSync(root);
  const prepared = repairs.map((repair) => {
    const { file, text, mode } = original(canonical, repair);
    const lines = text.split(/(\r\n?|\n)/);
    for (const change of repair.lines) {
      const index = (change.line - 1) * 2;
      if (lines[index] !== change.before || /[\r\n]/.test(change.after))
        throw new Error("Repair line changed after analysis.");
      lines[index] = change.after;
    }
    return {
      file,
      repair,
      mode,
      text: lines.join(""),
      temp: join(dirname(file), ".stale-" + randomUUID()),
    };
  });
  const staged = new Set<string>();
  try {
    for (const { temp, text, mode } of prepared) {
      writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
      staged.add(temp);
      chmodSync(temp, mode);
    }
    // Check every destination before committing the batch. A target may
    // itself be a document updated by an earlier operation in this plan.
    for (const { repair } of prepared) {
      if (
        !repair.targets?.length ||
        repair.targets.some(
          (target) => fileMarker(canonical, target.path) !== target.marker,
        )
      )
        throw new Error(
          "A repair destination changed after analysis. Run fix again.",
        );
    }
    for (const { file, repair, temp } of prepared) {
      original(canonical, repair);
      renameSync(temp, file);
      staged.delete(temp);
    }
  } finally {
    for (const temp of staged) unlinkSync(temp);
  }
}
