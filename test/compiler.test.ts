import { expect, test } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectExports } from "../src/compiler.js";
import { commit, entry, git, sdk, write } from "./fixture.js";

test("compiler distinguishes immutable removal, alias, unresolved star and generated entry", () => {
  const root = mkdtempSync(join(tmpdir(), "stale-spike-"));
  try {
    const base = sdk(root);
    write(root, entry, "export const other = 1;\n");
    const head = commit(root, "Remove public function");
    const filesAt = (ref: string) =>
      new Map([[entry, git(root, "show", ref + ":" + entry)]]);
    write(root, entry, "export * from './missing.js';");
    expect(inspectExports(entry, filesAt(base))).toMatchObject({
      state: "known",
      names: new Map([
        ["createClient", expect.objectContaining({ value: true })],
      ]),
    });
    expect(inspectExports(entry, filesAt(head))).toMatchObject({
      state: "known",
      names: new Map([["other", expect.objectContaining({ value: true })]]),
    });
    const backing = "packages/sdk/src/internal.ts";
    expect(
      inspectExports(
        entry,
        new Map([
          [entry, "export { renamed as createClient } from './internal.js';"],
          [backing, "export function renamed() {}"],
        ]),
      ),
    ).toMatchObject({
      state: "known",
      names: new Map([
        ["createClient", expect.objectContaining({ value: true })],
      ]),
    });
    expect(
      inspectExports(
        entry,
        new Map([[entry, "export * from './missing.js';"]]),
      ),
    ).toMatchObject({ state: "unknown" });
    expect(
      inspectExports("packages/sdk/dist/index.js", filesAt(base)),
    ).toMatchObject({ state: "unknown" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
