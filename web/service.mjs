import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolated } from "../dist/isolated.js";
import { ruleIds } from "../dist/policy.js";
import { sanitizeReport } from "../dist/report.js";
import { download, repository, revision, ScanError } from "./archive.mjs";

const oid = /^[a-f0-9]{40}$/;
let active = 0;

async function github(repo, path, signal) {
  const response = await fetch("https://api.github.com/repos/" + repo + path, {
    redirect: "error",
    signal,
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "stale-public-doc-scanner",
    },
  });
  if (response.status === 403 || response.status === 429)
    throw new ScanError(
      429,
      "GitHub has temporarily limited pull request lookups. Compare two revisions directly or try again later.",
    );
  if (response.status === 404)
    throw new ScanError(
      404,
      "GitHub could not find this public pull request or its commits.",
    );
  if (!response.ok)
    throw new ScanError(
      502,
      "GitHub could not resolve this pull request. Try two commit SHAs.",
    );
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > 4 * 1024 ** 2)
      throw new ScanError(
        413,
        "This pull request is too large for an online comparison. Try the CLI.",
      );
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function resolveInput({ url, base, head, ref }, signal) {
  const pull =
    typeof url === "string" &&
    /^(.*?)\/pull\/([1-9]\d{0,9})(?:\/(?:files|commits|checks))?\/?$/i.exec(
      url.trim(),
    );
  const repo = repository(pull ? pull[1] : url);
  if (pull) {
    if (base !== undefined || head !== undefined || ref !== undefined)
      throw new ScanError(
        400,
        "A pull request already selects both revisions.",
      );
    const pr = Number(pull[2]);
    const details = await github(repo, "/pulls/" + pr, signal);
    const from = details.base?.sha;
    const to = details.head?.sha;
    if (!oid.test(from) || !oid.test(to))
      throw new ScanError(422, "The pull request commits are unavailable.");
    // Request a later page to omit GitHub's potentially large file patches.
    const comparison = await github(
      repo,
      "/compare/" + from + "..." + to + "?per_page=1&page=2",
      signal,
    );
    const mergeBase = comparison.merge_base_commit?.sha;
    if (!oid.test(mergeBase))
      throw new ScanError(
        422,
        "The common ancestor is unavailable. Compare explicit revisions instead.",
      );
    return { repo, pr, base: mergeBase, head: to };
  }
  if (
    (ref !== undefined && (base !== undefined || head !== undefined)) ||
    (head !== undefined && base === undefined)
  )
    throw new ScanError(
      400,
      "Supply a single revision or a base and head to compare.",
    );
  if (base !== undefined)
    return {
      repo,
      base: revision(base),
      head: revision(head === undefined ? "HEAD" : head),
    };
  return { repo, head: revision(ref === undefined ? "HEAD" : ref) };
}

function summarize(report) {
  const {
    summary,
    coverage,
    findings,
    references: claims = [],
  } = sanitizeReport(report);
  const results = findings
    .filter((f) => f.classification !== "unchecked")
    .sort(
      (a, b) =>
        Number(a.lifecycle === "existing") - Number(b.lifecycle === "existing"),
    )
    .slice(0, 100)
    .map(
      ({
        claim: { span },
        ruleId,
        classification,
        lifecycle,
        message,
        after,
        fix,
      }) => {
        const evidence = after.find((item) => item.path);
        // A missing file has no source link on the head revision.
        const missing = [
          "file.link-missing",
          "file.path-removed",
          "nav.page-missing",
          "file.image-missing",
        ].includes(ruleId);
        const source =
          evidence && !missing
            ? { path: evidence.path, line: evidence.line }
            : undefined;
        return {
          path: span.path,
          line: span.startLine,
          ruleId,
          classification,
          lifecycle,
          message: message.slice(0, 500),
          fix,
          source,
        };
      },
    );
  const references = [];
  let bytes = 0;
  let referencesTruncated = false;
  for (const claim of claims) {
    if (claim.state === "unchecked") continue;
    for (const evidence of claim.evidence) {
      if (!evidence.path) continue;
      const entry = {
        source: evidence.path,
        path: claim.span.path,
        line: claim.span.startLine,
        ruleId: claim.ruleId,
        detail: claim.message.slice(0, 250),
        state: claim.state,
      };
      bytes += Buffer.byteLength(JSON.stringify(entry));
      if (references.length === 1000 || bytes > 1024 ** 2) {
        referencesTruncated = true;
        break;
      }
      references.push(entry);
    }
    if (referencesTruncated) break;
  }
  const patch = report.repairs?.map((r) => r.patch).join("");
  return {
    summary,
    coverage,
    results,
    references,
    referencesTruncated,
    ...(patch ? { patch } : {}),
  };
}

export async function publicScan(input, { badge = false } = {}) {
  if (active >= 2)
    throw new ScanError(429, "The scanner is busy. Try again shortly.");
  active++;
  let temp;
  const signal = AbortSignal.timeout(20000);
  try {
    const { repo, pr, base, head } = await resolveInput(input ?? {}, signal);
    temp = await mkdtemp(join(tmpdir(), "stale-web-"));
    const root = join(temp, "head");
    await mkdir(root);
    const archiveUnavailable = { head: [], base: [] };
    const sha = await download(
      repo,
      root,
      signal,
      fetch,
      head,
      archiveUnavailable.head,
    );
    let archiveBase, baseSha;
    if (base) {
      archiveBase = join(temp, "base");
      await mkdir(archiveBase);
      baseSha = await download(
        repo,
        archiveBase,
        signal,
        fetch,
        base,
        archiveUnavailable.base,
      );
    }
    const report = await isolated(
      {
        mode: base ? "check" : "scan",
        root,
        archiveBase,
        archiveUnavailable,
        rules: ruleIds,
        verbose: false,
        failOn: "none",
        references: !badge,
        repairs: !badge,
        includeExisting: true,
      },
      25,
    );
    if (!report.complete)
      throw new ScanError(
        422,
        "Analysis could not finish. Run npx @0xque/stale scan locally for details.",
      );
    if (badge) return { summary: report.summary, coverage: report.coverage };
    return { repo, sha, baseSha, pr, ...summarize(report) };
  } catch (error) {
    if (error instanceof ScanError) throw error;
    if (signal.aborted)
      throw new ScanError(
        504,
        "GitHub download timed out. Try a smaller repository or scan locally.",
      );
    throw new ScanError(
      502,
      "Unable to read the GitHub archive. Try again later.",
    );
  } finally {
    active--;
    if (temp) await rm(temp, { recursive: true, force: true, maxRetries: 2 });
  }
}
