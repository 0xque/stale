import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { preview } from "vite";

const cwd = mkdtempSync(join(tmpdir(), "stale-site-"));
const git = (...args) => execFileSync("git", args, { cwd });
const nativeFetch = globalThis.fetch;
const archive = new Map();
function revision(link) {
  writeFileSync(join(cwd, "README.md"), "# Start\n\n[Guide](" + link + ")\n");
  git("add", "-A");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "docs",
  );
  const sha = git("rev-parse", "HEAD").toString().trim();
  const bytes = git("archive", "--format=tar.gz", "--prefix=repo/", "HEAD");
  archive.set(sha, bytes);
  return sha;
}
let server, browser;
try {
  git("init", "-q");
  writeFileSync(join(cwd, "guide.md"), "# Guide\n");
  const base = revision("guide.md");
  const head = revision("Guide.md");
  archive.set("HEAD", archive.get(head));
  archive.set("v1", archive.get(base));
  archive.set("v2", archive.get(head));

  // The browser, HTTP handlers, archive extraction and scanner are real.
  // Substitute only the two GitHub endpoints to keep CI offline and repeatable.
  globalThis.fetch = async (url) => {
    if (url === "https://api.github.com/repos/test/demo/pulls/7")
      return Response.json({ base: { sha: base }, head: { sha: head } });
    if (
      url.startsWith(
        "https://api.github.com/repos/test/demo/compare/" + base + "..." + head,
      )
    )
      return Response.json({ merge_base_commit: { sha: base } });
    const prefix = "https://codeload.github.com/test/demo/tar.gz/";
    assert.ok(url.startsWith(prefix), url);
    const data = archive.get(url.slice(prefix.length));
    return data ? new Response(data) : new Response(null, { status: 404 });
  };
  server = await preview({
    configFile: "site/vite.config.ts",
    preview: { host: "127.0.0.1", port: 0 },
  });
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  const executablePath =
    process.env.CHROME_BIN ||
    ["/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);
  browser = await chromium.launch(
    executablePath ? { executablePath } : { channel: "chrome" },
  );
  const errors = [];
  const html = readFileSync("site-dist/index.html", "utf8");
  assert.match(html, /<h1\b/);
  assert.match(html, /<form id="scan"/);
  const accessible = async (page) => {
    await page.addScriptTag({
      path: fileURLToPath(import.meta.resolve("axe-core/axe.min.js")),
    });
    const violations = await page.evaluate(async () =>
      (await window.axe.run()).violations.map(({ id, nodes }) => [
        id,
        nodes.slice(0, 3).map((n) => n.target),
      ]),
    );
    assert.deepEqual(violations, []);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      page.viewportSize().width,
    );
  };
  for (const width of [1440, 390, 320]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 844 },
      colorScheme: width === 390 ? "dark" : "light",
      reducedMotion: "reduce",
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(30000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(origin);
    await page.locator("#themebtn[aria-label^='Switch to']").waitFor();
    await accessible(page);
    const theme = page.locator("#themebtn");
    const originalTheme = await page.locator("html").getAttribute("data-theme");
    const oppositeTheme = originalTheme === "light" ? "dark" : "light";
    assert.equal(await theme.locator(".q-theme-disc").count(), 1);
    await theme.focus();
    await theme.press("Enter");
    await page.locator(`html[data-theme="${oppositeTheme}"]`).waitFor();
    assert.equal(
      await theme.getAttribute("aria-label"),
      "Switch to " + originalTheme + " theme",
    );
    assert.equal(
      await page.evaluate(() => localStorage.getItem("stale-theme")),
      oppositeTheme,
    );
    await accessible(page);
    await page.reload();
    await page.locator(`html[data-theme="${oppositeTheme}"]`).waitFor();
    await theme.click();
    await page.locator(`html[data-theme="${originalTheme}"]`).waitFor();
    assert.equal(await page.locator("html.stale-theme-reveal").count(), 0);
    const repo = page.locator("#repo");
    await repo.fill("https://example.invalid/test/demo");
    await page.locator("#scan [type=submit]").click();
    assert.equal(await repo.getAttribute("aria-invalid"), "true");
    await repo.fill(
      width === 1440
        ? "test/demo"
        : "https://github.com/test/demo/pull/7/files",
    );
    await page.locator("#scan [type=submit]").click();
    const finding = page.locator(".finding a").first();
    await finding.waitFor();
    assert.equal(
      await finding.getAttribute("href"),
      "https://github.com/test/demo/blob/" + head + "/README.md#L3",
    );
    await page.getByText("Coverage by rule").click();
    await page.getByText("Explore dependencies").click();
    await page.locator("#source-file").waitFor();
    await accessible(page);
    if (width === 1440) {
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByText("Download patch").click(),
      ]);
      git("apply", "--check", await download.path());
      await page.getByText("Copy scan link").click();
      const link = await page.evaluate(() => navigator.clipboard.readText());
      assert.equal(link, origin + "/scan/test/demo?ref=" + head);
      await page.getByText("Copy README badge").click();
      const badge = await page.evaluate(() => navigator.clipboard.readText());
      assert.ok(badge.includes("/api/badge?repo=test/demo&ref=" + head));
      const svg = await page.request.get(
        origin + "/api/badge?repo=test/demo&ref=" + head,
      );
      assert.match(await svg.text(), /1 confirmed/);
      await page.goto(origin + "/scan/test/demo?base=v1&head=v2");
      await finding.waitFor();
      assert.match(
        await page.locator(".report h2").innerText(),
        /1 new confirmed issue/i,
      );
      await page.getByLabel("Close scan report").click();
      assert.equal(new URL(page.url()).pathname, "/");
    } else {
      await page.getByText("PR #7").waitFor();
    }
    await ctx.close();
    console.log("Scanner, layout and accessibility passed at " + width + "px.");
  }
  const animatedContext = await browser.newContext({
    colorScheme: "light",
    reducedMotion: "no-preference",
  });
  const animatedPage = await animatedContext.newPage();
  animatedPage.on("pageerror", (e) => errors.push(e.message));
  await animatedPage.goto(origin);
  await animatedPage
    .locator("#themebtn[aria-label='Switch to dark theme']")
    .waitFor();
  const supportsTransition = await animatedPage.evaluate(() =>
    Boolean(document.startViewTransition),
  );
  await animatedPage.locator("#themebtn").click();
  if (supportsTransition)
    await animatedPage.locator("html.stale-theme-reveal").waitFor();
  await animatedPage.locator('html[data-theme="dark"]').waitFor();
  await animatedPage
    .locator("html.stale-theme-reveal")
    .waitFor({ state: "detached" });
  await animatedPage.locator("#themebtn").click();
  await animatedPage.locator('html[data-theme="light"]').waitFor();
  await animatedPage
    .locator("html.stale-theme-reveal")
    .waitFor({ state: "detached" });
  // Verify the native sticky chapter parks, advances, reverses and releases.
  const story = animatedPage.locator(".benefit-story");
  await story.locator(".story-sticky").waitFor();
  await animatedPage.setViewportSize({ width: 1440, height: 900 });
  await story.waitFor();
  await animatedPage.locator(".benefit-story[data-story-ready]").waitFor();
  const scrollStory = async (progress) => {
    await story.evaluate((element, position) => {
      const inner = element.firstElementChild;
      const top = parseFloat(getComputedStyle(inner).top);
      window.scrollTo(
        0,
        element.getBoundingClientRect().top +
          window.scrollY -
          top +
          (element.offsetHeight - inner.offsetHeight) * position,
      );
    }, progress);
  };
  for (const [progress, step] of [
    [0.1, "0"],
    [0.5, "1"],
    [0.9, "2"],
    [0.5, "1"],
  ]) {
    await scrollStory(progress);
    await animatedPage.waitForFunction(
      (expected) =>
        document.querySelector(".benefit-story").dataset.storyStep === expected,
      step,
    );
    await animatedPage.waitForFunction(
      () =>
        Math.abs(
          document.querySelector(".story-sticky").getBoundingClientRect().top -
            84,
        ) < 2,
    );
  }
  await scrollStory(1.35);
  await animatedPage.waitForFunction(
    () =>
      document.querySelector(".story-sticky").getBoundingClientRect().top < 40,
  );
  await animatedPage.emulateMedia({ reducedMotion: "reduce" });
  await animatedPage.waitForFunction(
    () =>
      !document
        .querySelector(".benefit-story")
        .hasAttribute("data-story-ready"),
  );
  assert.equal(
    await story
      .locator(".story-sticky")
      .evaluate((el) => getComputedStyle(el).position),
    "static",
  );
  await animatedPage.emulateMedia({ reducedMotion: "no-preference" });
  await animatedPage.setViewportSize({ width: 390, height: 844 });
  await animatedPage.waitForFunction(
    () =>
      !document
        .querySelector(".benefit-story")
        .hasAttribute("data-story-ready"),
  );
  assert.equal(
    await story
      .locator(".story-sticky")
      .evaluate((el) => getComputedStyle(el).position),
    "static",
  );
  await accessible(animatedPage);
  console.log(
    "Pinned chapter, reverse scrolling, release, reduced motion and mobile fallback passed.",
  );
  await animatedContext.close();
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await server?.close();
  globalThis.fetch = nativeFetch;
  rmSync(cwd, { recursive: true, force: true });
}
