import { build } from "esbuild";
import { zipSync } from "fflate";
import { fork, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(resolve(root, path));
const { version } = JSON.parse(read("package.json"));
const output = join(root, "artifacts");
mkdirSync(output, { recursive: true });
for (const manifest of [
  "extensions/vscode/package.json",
  "extensions/browser/manifest.json",
]) {
  if (JSON.parse(read(manifest)).version !== version)
    throw new Error("Update the version in " + manifest);
}

function notices(inputs) {
  const packages = new Set();
  for (const input of Object.keys(inputs)) {
    const match = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
    if (match) packages.add(match[1]);
  }
  return [...packages]
    .sort()
    .map((folder) => {
      const meta = JSON.parse(read(folder + "/package.json"));
      const licenses = readdirSync(join(root, folder)).filter((name) =>
        /^(?:licen[cs]e|copyright|notice|thirdpartynotice)(?:\..+)?$/i.test(
          name,
        ),
      );
      if (meta.name === "format" && meta.version === "0.2.2") {
        const license = read(join(folder, "Readme.md"))
          .toString()
          .split("\nLicense\n")
          .at(-1);
        return (
          "format@0.2.2\nLicense\n" +
          license +
          read("LICENSE").toString().split("\n").slice(4).join("\n")
        );
      }
      if (!licenses.length) throw new Error("Missing license for " + folder);
      return [
        meta.name + "@" + meta.version,
        ...licenses.map((name) => read(join(folder, name)).toString()),
      ].join("\n");
    })
    .join("\n\n");
}

// Check the bundle in isolation. A missing runtime dependency can pass unit
// tests when the development node_modules is on the resolution path.
async function verifyBundle(dir) {
  const fixture = mkdtempSync(join(tmpdir(), "stale-editor-smoke-"));
  const engine = fork(join(dir, "engine.cjs"), [], {
    cwd: dir,
    execArgv: [],
    env: { ...process.env, NODE_PATH: "", NODE_OPTIONS: "" },
  });
  try {
    writeFileSync(join(fixture, "README.md"), "[guide](Guide.md)\n");
    writeFileSync(join(fixture, "guide.md"), "# Guide\n");
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => engine.kill(), 15000);
      engine.on("message", ({ result }) => {
        if (!result) return;
        if (result?.files?.[0]?.fixes?.[0]?.after !== "[guide](guide.md)")
          reject(new Error("Bundled scanner did not return a verified fix."));
        else resolve();
      });
      engine.on("error", reject);
      engine.once("exit", () => {
        clearTimeout(timeout);
        reject(new Error("Bundled scanner exited without a report."));
      });
      engine.send({ root: fixture, mode: "scan" });
    });
  } finally {
    engine.kill();
    rmSync(fixture, { recursive: true, force: true });
  }
}

const staging = mkdtempSync(join(tmpdir(), "stale-vsix-"));
try {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ["extensions/vscode/engine.mjs"],
    bundle: true,
    platform: "node",
    mainFields: ["module", "main"],
    target: "node22",
    format: "cjs",
    metafile: true,
    minify: true,
    outfile: join(staging, "engine.cjs"),
  });
  writeFileSync(
    join(staging, "ThirdPartyNotices.txt"),
    notices(result.metafile.inputs),
  );
  for (const path of [
    "extensions/vscode/extension.cjs",
    "extensions/vscode/package.json",
    "extensions/vscode/README.md",
    "extensions/icon.png",
    "LICENSE",
  ])
    copyFileSync(
      join(root, path),
      join(staging, path.slice(path.lastIndexOf("/") + 1)),
    );
  await verifyBundle(staging);
  const vsix = join(output, "stale-" + version + ".vsix");
  if (!process.env.npm_execpath)
    throw new Error("Run npm run package:extensions.");
  const vsce = spawnSync(
    process.execPath,
    [
      process.env.npm_execpath,
      "exec",
      "--yes",
      "--ignore-scripts",
      "--package=@vscode/vsce@4.1.1",
      "--",
      "vsce",
      "package",
      "--no-dependencies",
      "--out",
      vsix,
    ],
    { cwd: staging, stdio: "inherit" },
  );
  if (vsce.status !== 0) throw new Error("VSIX packaging failed.");
} finally {
  rmSync(staging, { recursive: true, force: true });
}
const { outputFiles } = await build({
  absWorkingDir: root,
  entryPoints: ["extensions/browser/content.mjs"],
  bundle: true,
  platform: "browser",
  target: "chrome110",
  format: "iife",
  write: false,
});
const zip = join(output, "stale-github-" + version + ".zip");
writeFileSync(
  zip,
  zipSync({
    "manifest.json": read("extensions/browser/manifest.json"),
    "content.js": outputFiles[0].contents,
    "icon.png": read("extensions/icon.png"),
    "README.md": read("extensions/browser/README.md"),
    LICENSE: read("LICENSE"),
  }),
);
console.log("Created", zip);
