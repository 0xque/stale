import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

// Pre-render the same component tree the browser hydrates. Keep the renderer
// outside the published directory and never embed scan results in the page.
const temp = await mkdtemp(resolve(".stale-render-"));
try {
  const entry = resolve(temp, "app.mjs");
  await build({
    entryPoints: ["site/app.tsx"],
    outfile: entry,
    bundle: true,
    packages: "external",
    format: "esm",
    platform: "node",
    target: "node22",
    jsx: "automatic",
    tsconfig: "tsconfig.site.json",
  });
  const { App } = await import(pathToFileURL(entry).href);
  for (const page of ["home", "privacy", "terms", "404"]) {
    const file = resolve(
      "site-dist",
      (page === "home" ? "index" : page) + ".html",
    );
    const template = await readFile(file, "utf8");
    const placeholder = '<div id="root"></div>';
    if (!template.includes(placeholder))
      throw new Error("Missing React root in " + file);
    const html = renderToString(createElement(App, { page }));
    if (!html.includes("<h1"))
      throw new Error("Missing page heading on " + page);
    await writeFile(
      file,
      template.replace(placeholder, () => '<div id="root">' + html + "</div>"),
    );
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
