import fs from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const live = process.argv.includes("--live");
const workspace =
  process.env.STALE_BENCH_DIR || fs.mkdtempSync("/tmp/stale-oss-");
process.chdir(workspace);
console.log("Benchmark workspace", process.cwd());
// Launch from a dedicated temporary directory, never from a target checkout.
for (const dir of ["work", "logs", "results", "cache", "home"])
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const read = (f) => fs.readFileSync(f, "utf8");
const env = {
  HOME: path.resolve("home"),
  PATH: "/usr/bin:/bin",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_LFS_SKIP_SMUDGE: "1",
  GIT_ALLOW_PROTOCOL: "https",
  LC_ALL: "C",
};
if (live && !fs.existsSync("ranking.json"))
  fs.writeFileSync(
    "ranking.json",
    execFileSync(
      "gh",
      [
        "api",
        "-X",
        "GET",
        "search/repositories",
        "-f",
        "q=language:TypeScript archived:false is:public",
        "-f",
        "sort=stars",
        "-f",
        "order=desc",
        "-F",
        "per_page=100",
      ],
      { maxBuffer: 4e6 },
    ),
  );
const ranking = live
  ? JSON.parse(read("ranking.json"))
  : {
      items: JSON.parse(read(path.join(here, "oss-100.json"))).sample.map(
        (r) => ({
          id: r.rank,
          full_name: r.repo,
          html_url: "https://github.com/" + r.repo,
          size: r.sizeKiB,
          sha: r.sha,
        }),
      ),
    };
if (
  ranking.incomplete_results ||
  new Set(ranking.items.map((r) => r.id)).size !== 100
)
  throw Error("bad ranking");
const retryOnly = process.argv.includes("--retry-failed");
const queue = ranking.items
  .map((r, i) => ({
    rank: i + 1,
    repo: r.full_name,
    revision: r.sha,
    url: r.html_url,
    branch: r.default_branch,
    stars: r.stargazers_count,
    sizeKiB: r.size,
  }))
  .filter((r) => {
    const file = "logs/" + r.rank + ".json";
    if (!retryOnly) return !fs.existsSync(file);
    if (!fs.existsSync(file)) return false;
    const prior = JSON.parse(read(file));
    if (!prior.error || prior.report) return false;
    r.priorAttempts = [...(prior.priorAttempts || []), prior];
    return true;
  });
let safe;
if (queue.length) {
  const version = execFileSync(
    "npx",
    ["-y", "@0xque/stale@0.1.0", "--version"],
    {
      encoding: "utf8",
      env: {
        ...env,
        npm_config_cache: path.resolve("cache"),
        npm_config_ignore_scripts: "true",
        npm_config_audit: "false",
      },
    },
  );
  if (version.trim() !== "0.1.0") throw Error("Wrong package version");
  const caches = fs
    .readdirSync("cache/_npx")
    .map((key) => path.resolve("cache/_npx", key))
    .filter((dir) =>
      fs.existsSync(path.join(dir, "node_modules/@0xque/stale/package.json")),
    );
  if (caches.length !== 1)
    throw Error("Expected one npx installation in dedicated cache");
  safe = caches[0];
}
const free = () => {
  const s = fs.statfsSync(".");
  return s.bavail * s.bsize;
};
const sleep = (t) => new Promise((r) => setTimeout(r, t));
function run(cmd, args, timeout) {
  return new Promise((resolve) => {
    let out = [],
      err = [],
      cause = "";
    const c = spawn(cmd, args, {
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const kill = (msg) => {
      cause = msg;
      try {
        process.kill(-c.pid, "SIGKILL");
      } catch {}
    };
    const timer = setTimeout(() => kill("timeout"), timeout);
    const space = setInterval(() => {
      if (free() < 700e6 && cmd === "git") kill("disk guard");
    }, 500);
    c.stdout.on("data", (d) => out.push(d));
    c.stderr.on("data", (d) => err.push(d));
    c.on("close", (code, signal) => {
      clearTimeout(timer);
      clearInterval(space);
      resolve({
        code,
        signal,
        cause,
        out: Buffer.concat(out).toString(),
        err: Buffer.concat(err).toString().slice(-2000),
      });
    });
  });
}
function collect(dir, r) {
  const git = (...args) =>
    execFileSync("git", ["-C", dir, ...args], {
      env,
      encoding: "utf8",
      maxBuffer: 64e6,
    });
  const files = git("ls-files", "-z").split("\0").filter(Boolean),
    set = new Set(files);
  r.trackedFiles = files.length;
  const byName = new Map(),
    cache = new Map();
  for (const f of files) {
    const n = path.basename(f).toLowerCase();
    if (!byName.has(n)) byName.set(n, []);
    byName.get(n).push(f);
  }
  function lines(f) {
    if (!set.has(f)) return [];
    if (cache.has(f)) return cache.get(f);
    const full = path.join(dir, f);
    if (!fs.lstatSync(full).isFile() || fs.statSync(full).size > 3000000)
      return [];
    const data = read(full).split(/\r\n|\n|\r/);
    cache.set(f, data);
    return data;
  }
  r.evidence = [];
  for (const [index, f] of r.report.findings.entries()) {
    if (f.classification !== "confirmed") continue;
    const { span } = f.claim,
      doc = lines(span.path);
    const item = {
      index,
      file: span.path,
      line: span.startLine,
      ruleId: f.ruleId,
      source:
        r.url +
        "/blob/" +
        r.sha +
        "/" +
        span.path.split("/").map(encodeURIComponent).join("/") +
        "#L" +
        span.startLine,
      snippet: doc.slice(span.startLine - 1, span.endLine).join("\n"),
      context: doc
        .slice(Math.max(0, span.startLine - 3), span.endLine + 2)
        .map((s) => s.slice(0, 400)),
    };
    const target = f.after[0]?.path;
    if (target) {
      item.target = target;
      if (f.ruleId === "file.link-missing") {
        item.sameName = (
          byName.get(path.basename(target).toLowerCase()) || []
        ).slice(0, 20);
        item.siblings = files
          .filter((s) => path.dirname(s) === path.dirname(target))
          .slice(0, 40);
        item.tracked =
          set.has(target) || files.some((s) => s.startsWith(target + "/"));
      }
      if (f.ruleId === "heading.missing")
        item.headings = lines(target)
          .filter((s) => /^#{1,6} /.test(s))
          .slice(0, 100)
          .map((s) => s.slice(0, 160));
      if (f.ruleId === "script.missing")
        try {
          item.scripts = Object.keys(
            JSON.parse(lines(target).join("\n")).scripts || {},
          );
        } catch {}
    }
    r.evidence.push(item);
  }
}
async function bench(r) {
  const dir = path.resolve("work/" + r.rank);
  if (fs.existsSync(dir))
    throw Error("Unexpected checkout already exists " + dir);
  r.started = new Date().toISOString();
  r.attempts = [];
  console.log("start", r.rank, r.repo);
  try {
    for (let i = 0; i < 2; i++) {
      const a = await run(
        "git",
        [
          "-c",
          "http.lowSpeedLimit=100",
          "-c",
          "http.lowSpeedTime=60",
          "-c",
          "core.hooksPath=/dev/null",
          "clone",
          "--depth",
          "1",
          "--no-tags",
          ...(r.revision ? ["--revision=" + r.revision] : ["--single-branch"]),
          r.url + ".git",
          dir,
        ],
        retryOnly ? 1800000 : 420000,
      );
      r.attempts.push({
        code: a.code,
        error: a.code === 0 ? null : a.cause || a.err,
      });
      if (a.code === 0) break;
      fs.rmSync(dir, { recursive: true, force: true });
      if (i === 1 || a.cause) throw Error(a.cause || a.err);
      await sleep(2000);
    }

    r.sha = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
      env,
      encoding: "utf8",
    }).trim();
    const start = Date.now();
    if (r.revision && r.sha !== r.revision) throw Error("Wrong commit");
    const a = await run(
      "bwrap",
      [
        "--ro-bind",
        "/usr",
        "/usr",
        "--symlink",
        "usr/bin",
        "/bin",
        "--symlink",
        "usr/lib",
        "/lib",
        "--symlink",
        "usr/lib",
        "/lib64",
        "--proc",
        "/proc",
        "--dev",
        "/dev",
        "--unshare-all",
        "--die-with-parent",
        "--ro-bind",
        path.resolve("cache"),
        "/cache",
        "--ro-bind",
        dir,
        "/repo",
        "--ro-bind",
        safe,
        "/safe",
        "--chdir",
        "/safe",
        "--clearenv",
        "--setenv",
        "PATH",
        "/usr/bin:/bin",
        "--setenv",
        "HOME",
        "/safe",
        "--setenv",
        "npm_config_cache",
        "/cache",
        "--setenv",
        "npm_config_ignore_scripts",
        "true",
        "--setenv",
        "npm_config_offline",
        "true",
        "--setenv",
        "npm_config_logs_max",
        "0",
        "--",
        "npx",
        "-y",
        "@0xque/stale@0.1.0",
        "scan",
        "--format",
        "json",
        "--root",
        "/repo",
      ],
      150000,
    );
    r.scanMs = Date.now() - start;
    r.exitCode = a.code;
    r.stderr = a.err;
    if (a.cause) throw Error(a.cause);
    r.report = JSON.parse(a.out);
    if (r.report.toolVersion !== "0.1.0" || r.report.exitCode !== a.code)
      throw Error("version/exit mismatch");
    collect(dir, r);
  } catch (e) {
    r.error = e.message;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    r.finished = new Date().toISOString();
    fs.writeFileSync("logs/" + r.rank + ".json", JSON.stringify(r));
    console.log(
      "done",
      r.rank,
      r.repo,
      r.exitCode,
      r.report?.summary.newConfirmed,
      r.error || r.report?.diagnostics[0]?.message || "",
      Math.round(free() / 1e6),
    );
  }
}
const big = queue.filter((r) => r.sizeKiB > 1000000),
  small = queue.filter((r) => r.sizeKiB <= 1000000);
async function worker(list) {
  while (list.length) {
    if (free() < 1500e6) {
      await sleep(1500);
      continue;
    }
    await bench(list.shift());
  }
}
await Promise.all([
  ...Array.from({ length: 3 }, () => worker(big)),
  ...Array.from({ length: 2 }, () => worker(small)),
]);
const counts = { complete: 0, affected: 0, incomplete: 0, rules: {} };
for (let i = 1; i <= 100; i++) {
  const r = JSON.parse(read("logs/" + i + ".json"));
  if (r.error || ![0, 1].includes(r.exitCode)) {
    counts.incomplete++;
    continue;
  }
  counts.complete++;
  if (r.evidence.length) counts.affected++;
  for (const e of r.evidence)
    counts.rules[e.ruleId] = (counts.rules[e.ruleId] ?? 0) + 1;
}
fs.writeFileSync("results/counts.json", JSON.stringify(counts, null, 2));
console.log(counts);
