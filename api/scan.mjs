import { ruleIds } from "../dist/policy.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolated } from "../dist/isolated.js";
import { sanitizeReport } from "../dist/report.js";
import { download, repository, ScanError } from "../web/archive.mjs";

let active = 0;
export default async function scan(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Use POST." });
  }
  if (active >= 2)
    return res
      .status(429)
      .json({ error: "The scanner is busy. Try again shortly." });
  active++;
  let root;
  const signal = AbortSignal.timeout(20000);
  try {
    const repo = repository(req.body?.url);
    root = await mkdtemp(join(tmpdir(), "stale-web-"));
    const sha = await download(repo, root, signal);
    const report = await isolated(
      { mode: "scan", root, rules: ruleIds, verbose: false, failOn: "none" },
      25,
    );
    if (!report.complete)
      throw new ScanError(
        422,
        "Analysis could not finish. Run npx @0xque/stale scan locally for details.",
      );
    const { summary, coverage, findings } = sanitizeReport(report);
    const results = findings
      .filter((f) => f.classification !== "unchecked")
      .slice(0, 100)
      .map(({ claim: { span }, ruleId, classification, message }) => ({
        path: span.path,
        line: span.startLine,
        ruleId,
        classification,
        message: message.slice(0, 500),
      }));
    return res.status(200).json({ repo, sha, summary, coverage, results });
  } catch (error) {
    if (error instanceof ScanError)
      return res.status(error.status).json({ error: error.message });
    if (signal.aborted)
      return res.status(504).json({
        error:
          "GitHub download timed out. Try a smaller repository or scan locally.",
      });
    return res
      .status(502)
      .json({ error: "Unable to read the GitHub archive. Try again later." });
  } finally {
    active--;
    if (root) await rm(root, { recursive: true, force: true });
  }
}
