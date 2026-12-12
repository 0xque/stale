import { expect, test } from "vitest";
import { extract } from "../src/documents.js";
import { parsePolicy } from "../src/policy.js";

test("handles multiline clone instructions and literal script forms", () => {
  const items = extract(
    "docs/setup.mdx",
    "```bash\ngit clone https://example.org/org/app.git\ncd app\npnpm run build\nyarn test\nbun dev\nnpm start\nnpm exec foo\n```",
    true,
  );
  expect(
    items
      .filter((c) => c.kind === "script")
      .map((c) => [c.script, c.explicitCwd]),
  ).toEqual(["build", "test", "dev", "start"].map((name) => [name, "."]));
  expect(items.filter((c) => c.kind === "unsupported")).toHaveLength(2);
});
test("keeps unsupported examples visible and never reads JSX attributes as links", () => {
  const claims = extract(
    "page.mdx",
    '<Box href="[bad](no.md)" />\n\n```python\nnpm test\n```\n\n```sh\ncd nowhere\nnpm test\n```',
    true,
  );
  expect(claims.map((c) => c.kind)).toEqual(["unsupported", "unsupported"]);
  expect(extract("page.mdx", "<Broken", true)[0]?.kind).toBe("unsupported");
});
test("limits discovery to included pages and honors both exclusion spellings", () => {
  const policy = parsePolicy(
    JSON.stringify({
      schemaVersion: 1,
      docs: {
        include: ["docs/**"],
        ignore: ["docs/a.md"],
        exclude: ["docs/b.md"],
      },
    }),
    "test",
  );
  expect(
    ["docs/a.md", "docs/b.md", "docs/sub/c.mdx", "other/a.md"].filter(
      policy.docs,
    ),
  ).toEqual(["docs/sub/c.mdx"]);
});
