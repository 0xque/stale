import { useState, useRef, useMemo, useEffect, type Ref } from "react";
import { motion } from "motion/react";
import type { ScanResponse, ScanFinding, ScanReference } from "../web/types";
import { EASE_OUT, Icon, SNAP_SPRING, TAP, useCopy } from "./ui";

type Snapshot = { repo: string; sha: string };
type ReportProps = { data: ScanResponse };
const format = new Intl.NumberFormat("en").format;
function count(n: number, unit: string) {
  return format(n) + " " + unit + (n === 1 ? "" : "s");
}
const names: Record<string, string> = {
  "cli.command-removed": "Commands",
  "cli.default-changed": "Defaults",
  "package.bin-removed": "Binaries",
  "package.install-removed": "Installs",
  "workspace.missing": "Workspaces",
  "node.version-mismatch": "Node version",
  "license.mismatch": "License",
  "make.target-missing": "Make targets",
  "docker.service-missing": "Services",
  "docker.port-mismatch": "Ports",
  "action.input-removed": "Action inputs",
  "env.variable-missing": "Environment",
  "config.key-missing": "Config keys",
  "schema.example-invalid": "JSON examples",
  "api.endpoint-removed": "API paths",
  "api.method-changed": "HTTP methods",
  "file.image-missing": "Images",
  "file.case-mismatch": "Path case",
  "snippet.region-missing": "Code regions",
  "snippet.line-range-invalid": "Line ranges",
  "api.signature-changed": "Signatures",
  "file.link-missing": "File links",
  "heading.missing": "Headings",
  "nav.page-missing": "Navigation",
  "script.missing": "Scripts",
  "file.path-removed": "File paths",
  "api.export-removed": "Exports",
  "cli.flag-missing": "CLI flags",
};

function Line({
  data,
  path,
  line,
}: {
  data: Snapshot;
  path: string;
  line?: number;
}) {
  const file = path.split("/").map(encodeURIComponent).join("/");
  const href =
    "https://github.com/" +
    data.repo +
    "/blob/" +
    data.sha +
    "/" +
    file +
    (line ? "#L" + line : "");
  return (
    <a className="data" href={href} target="_blank" rel="noreferrer noopener">
      {path}
      {line ? ":" + line : ""}
      <Icon name="arrow-up-right" small />
    </a>
  );
}
const columns = [
  ["claims", "Total"],
  ["valid", "Valid"],
  ["confirmed", "Broken"],
  ["unchecked", "Unchecked"],
] as const;
function Coverage({ coverage }: { coverage: ScanResponse["coverage"] }) {
  const rules = Object.entries(coverage.rules);
  const inactive = rules
    .filter(([, rule]) => !rule.claims)
    .map(([id]) => names[id] || id);
  return (
    <details>
      <summary className="title-3">Coverage by rule</summary>
      {coverage.claims > 0 && (
        <table className="caption-5">
          <thead>
            <tr>
              <th scope="col" className="caption-3">
                Rule
              </th>
              {columns.map(([key, title]) => (
                <th key={key} className="caption-3" scope="col">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rules
              .filter(([, rule]) => rule.claims > 0)
              .map(([id, rule]) => (
                <tr key={id}>
                  <th className="caption-4" scope="row" title={id}>
                    {names[id] || id}
                  </th>
                  {columns.map(([key, title]) => (
                    <td key={key} className="data" data-label={title}>
                      {format(rule[key])}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      )}
      {inactive.length > 0 && (
        <details>
          <summary className="title-3">Rules with no references</summary>
          <p className="caption-2">{inactive.join(", ")}</p>
        </details>
      )}
      <p className="caption-2">
        {count(coverage.skippedDocuments, "document")} skipped. Unchecked
        references could not be verified in this snapshot.
      </p>
    </details>
  );
}

function Dependencies({ data }: ReportProps) {
  const grouped = useMemo(() => {
    const map = new Map<string, ScanReference[]>();
    for (const ref of data.references) {
      const group = map.get(ref.source);
      if (group) group.push(ref);
      else map.set(ref.source, [ref]);
    }
    return map;
  }, [data.references]);
  const sources = [...grouped.keys()].sort();
  const [source, setSource] = useState(sources[0] ?? "");
  const links = grouped.get(source) ?? [];
  return (
    <details>
      <summary className="title-3">Explore dependencies</summary>
      {sources.length === 0 ? (
        <p className="body-6">
          No dependencies could be traced to a source file in this scan.
        </p>
      ) : (
        <>
          <label className="title-4">
            Source file
            <select
              id="source-file"
              className="body-3"
              value={source}
              onChange={(event) => setSource(event.target.value)}
            >
              {sources.map((path) => (
                <option key={path} value={path}>
                  {path}
                </option>
              ))}
            </select>
          </label>
          <p aria-live="polite" className="caption-2">
            {count(links.length, "reference")} in{" "}
            {count(new Set(links.map((link) => link.path)).size, "document")}
          </p>
          <ul className="dependencies" data-lenis-prevent="">
            {links.map((link, index) => (
              <li className="body-6" key={index}>
                <Line data={data} path={link.path} line={link.line} />
                {link.state === "valid" ? (
                  <span className="good">Valid</span>
                ) : (
                  <span className="bad">Broken</span>
                )}
                <p className="caption-2">
                  {link.detail || names[link.ruleId] || link.ruleId}
                </p>
              </li>
            ))}
          </ul>
          {data.referencesTruncated && (
            <p className="caption-2">
              Showing the first {count(data.references.length, "reference")}{" "}
              across all source files.
            </p>
          )}
        </>
      )}
    </details>
  );
}

function Finding({
  data,
  item,
  ref,
}: {
  data: ScanResponse;
  item: ScanFinding;
  ref: Ref<HTMLElement>;
}) {
  const existing = item.lifecycle === "existing";
  const review = item.classification === "review";
  const label = existing
    ? "Existing"
    : review
      ? "Needs review"
      : data.baseSha
        ? "New"
        : "Confirmed";
  return (
    <motion.article
      className="finding body-6"
      ref={ref}
      tabIndex={-1}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: EASE_OUT }}
    >
      <Line data={data} path={item.path} line={item.line} />
      <div className="caption-2 issue-info">
        <span className={existing || review ? "" : "bad"}>{label}</span>
        <code>{item.ruleId}</code>
      </div>
      <div className="body-2">{item.message}</div>
      {item.fix && <p>{item.fix}</p>}
      {item.source && (
        <p className="caption-2">
          Source · <Line data={data} {...item.source} />
        </p>
      )}
    </motion.article>
  );
}
function Findings({ data }: ReportProps) {
  const { summary, results, coverage } = data;
  const total = summary.newConfirmed + summary.review + summary.existing;
  const [shown, setShown] = useState(5);
  const next = useRef<HTMLElement>(null);
  useEffect(() => {
    if (shown > 5) next.current?.focus();
  }, [shown]);
  if (!total)
    return (
      <div className="issues">
        <p className="body-6">
          {coverage.claims === coverage.unchecked
            ? "Try another revision or check your documentation paths in the repository configuration."
            : "Expand coverage to see which references Stale could verify."}
        </p>
      </div>
    );
  return (
    <div className="issues">
      {results.length < total && (
        <p className="caption-2">
          This report includes {format(results.length)} of{" "}
          {count(total, "finding")}. Online reports show up to 100. Run the CLI
          locally to inspect more.
        </p>
      )}
      {results.slice(0, shown).map((item, index) => (
        <Finding
          key={index}
          ref={index === shown - 5 ? next : null}
          data={data}
          item={item}
        />
      ))}
      {shown < results.length && (
        <button
          className="button-sm"
          type="button"
          onClick={() => setShown(shown + 5)}
        >
          <Icon name="caret-down" small />
          Show more findings
        </button>
      )}
    </div>
  );
}

function Actions({ data: { repo, sha, baseSha, patch } }: ReportProps) {
  const copy = useCopy();
  const [done, setDone] = useState<"link" | "badge" | null>(null);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), 1600);
    return () => clearTimeout(timer);
  }, [done]);
  function share() {
    const query = baseSha
      ? new URLSearchParams({ base: baseSha, head: sha })
      : new URLSearchParams({ ref: sha });
    return copy(
      location.origin + "/scan/" + repo + "?" + query,
      "Scan link copied",
    ).then((ok) => {
      if (ok) setDone("link");
    });
  }
  function copyBadge() {
    const badge = location.origin + "/api/badge?repo=" + repo + "&ref=" + sha;
    const single = location.origin + "/scan/" + repo + "?ref=" + sha;
    return copy(
      "[![Stale docs](" + badge + ")](" + single + ")",
      "Badge Markdown copied for " + sha.slice(0, 7),
    ).then((ok) => {
      if (ok) setDone("badge");
    });
  }
  function download() {
    if (!patch) return;
    const file = document.createElement("a");
    file.href = URL.createObjectURL(
      new Blob([patch], { type: "text/plain;charset=utf-8" }),
    );
    file.download = "stale-" + sha.slice(0, 7) + ".patch";
    file.click();
    setTimeout(() => URL.revokeObjectURL(file.href), 30000);
  }
  return (
    <div className="actions">
      <motion.button
        type="button"
        className={done === "link" ? "button-sm is-copied" : "button-sm"}
        whileTap={TAP}
        onClick={share}
      >
        <motion.span
          key={done === "link" ? "ok" : "idle"}
          className="icon-swap"
          initial={{ scale: 0.72, opacity: 0.4 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={SNAP_SPRING}
        >
          <Icon name={done === "link" ? "check" : "link-simple"} small />
        </motion.span>
        Copy scan link
      </motion.button>
      <motion.button
        type="button"
        className={done === "badge" ? "button-sm is-copied" : "button-sm"}
        whileTap={TAP}
        onClick={copyBadge}
        title="Badge for the head commit only"
      >
        <motion.span
          key={done === "badge" ? "ok" : "idle"}
          className="icon-swap"
          initial={{ scale: 0.72, opacity: 0.4 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={SNAP_SPRING}
        >
          <Icon name={done === "badge" ? "check" : "copy"} small />
        </motion.span>
        Copy README badge
      </motion.button>
      {patch && (
        <button type="button" className="button-sm" onClick={download}>
          <Icon name="file-arrow-down" small />
          Download patch
        </button>
      )}
    </div>
  );
}

export function reportTitle({ summary, baseSha, coverage }: ScanResponse) {
  const { newConfirmed, review, suppressed } = summary;
  if (coverage.claims === coverage.unchecked)
    return "No supported references checked";
  if (newConfirmed)
    return count(
      newConfirmed,
      baseSha ? "new confirmed issue" : "confirmed issue",
    );
  if (review) return count(review, "finding") + " to review";
  if (suppressed) return "No unsuppressed issues";
  return baseSha
    ? "No new issues in checked references"
    : "No issues in checked references";
}

function Commit({ repo, sha }: Snapshot) {
  return (
    <a
      className="data"
      href={"https://github.com/" + repo + "/commit/" + sha}
      target="_blank"
      rel="noreferrer noopener"
    >
      {sha.slice(0, 7)}
    </a>
  );
}

export function Report({ data, reset }: ReportProps & { reset: () => void }) {
  const { repo, pr, sha, baseSha, summary, coverage } = data;
  const { review, newConfirmed, existing, suppressed } = summary;
  const metrics = [
    count(coverage.documents, "document"),
    count(coverage.claims - coverage.unchecked, "reference") + " checked",
    format(coverage.unchecked) + " unchecked",
  ];
  if (review && newConfirmed) metrics.push(format(review) + " for review");
  if (baseSha) metrics.push(count(existing, "existing issue"));
  if (suppressed) metrics.push(format(suppressed) + " suppressed");
  return (
    <motion.article
      className="report"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.34, ease: EASE_OUT }}
    >
      <div className="revision caption-1">
        {repo}
        {pr && (
          <a
            className="data"
            href={"https://github.com/" + repo + "/pull/" + pr}
            target="_blank"
            rel="noreferrer noopener"
          >
            PR #{pr}
          </a>
        )}
        {baseSha && (
          <>
            <Commit repo={repo} sha={baseSha} />
            <Icon name="arrow-right" small />
          </>
        )}
        <Commit repo={repo} sha={sha} />
        <button
          className="icon-button"
          type="button"
          aria-label="Close scan report"
          onClick={reset}
        >
          <Icon name="x" small />
        </button>
      </div>
      <h2 className="heading-5">{reportTitle(data)}</h2>
      <p className="body-6 metrics">
        {metrics.map((metric) => (
          <span key={metric}>{metric}</span>
        ))}
      </p>
      <Actions data={data} />
      <Coverage coverage={coverage} />
      <Dependencies data={data} />
      <Findings data={data} />
    </motion.article>
  );
}
