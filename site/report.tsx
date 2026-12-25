import { useState, useRef, useEffect, type Ref } from "react";
import { motion } from "motion/react";
import type { ScanResponse, ScanFinding } from "../web/types";
import {
  count,
  Coverage,
  Dependencies,
  format,
  Line,
  names,
  type Snapshot,
} from "./report-sections";
import { EASE_OUT, Icon, SNAP_SPRING, TAP, useCopy } from "./ui";

type ReportProps = { data: ScanResponse };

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
  const ruleLabel = names[item.ruleId] || item.ruleId;
  const duplicateSource =
    item.source &&
    item.source.path === item.path &&
    item.source.line === item.line;
  return (
    <motion.article
      className="finding body-6"
      ref={ref}
      tabIndex={-1}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.26, ease: EASE_OUT }}
    >
      <Line data={data} path={item.path} line={item.line} />
      <div className="caption-2 issue-info">
        <span
          className={
            existing
              ? "issue-badge is-existing"
              : review
                ? "issue-badge is-review"
                : "issue-badge is-new"
          }
        >
          {label}
        </span>
        <span className="rule-label" title={item.ruleId}>
          {ruleLabel}
        </span>
        <code className="rule-id">{item.ruleId}</code>
      </div>
      <div className="body-2">{item.message}</div>
      {item.fix && <p>{item.fix}</p>}
      {item.source && !duplicateSource && (
        <p className="caption-2">
          Source <Line data={data} {...item.source} />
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
          key={
            item.ruleId + ":" + item.path + ":" + (item.line ?? 0) + ":" + index
          }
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
    <div className="actions-wrap">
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
      <p className="caption-5 badge-note">
        {baseSha ? (
          <>
            Link pins to <code>{baseSha.slice(0, 7)}</code>..
            <code>{sha.slice(0, 7)}</code>. Badge pins to{" "}
            <code>{sha.slice(0, 7)}</code>.
          </>
        ) : (
          <>
            Link and badge pin to commit <code>{sha.slice(0, 7)}</code>.
          </>
        )}
      </p>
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
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: EASE_OUT }}
    >
      <div className="revision caption-1">
        <div className="revision-meta">
          <span>{repo}</span>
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
          {baseSha ? (
            <span className="commit-pair">
              <Commit repo={repo} sha={baseSha} />
              <Icon name="arrow-right" small />
              <Commit repo={repo} sha={sha} />
            </span>
          ) : (
            <Commit repo={repo} sha={sha} />
          )}
        </div>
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
      <ul className="body-6 metrics" aria-label="Scan summary metrics">
        {metrics.map((metric) => (
          <li key={metric}>{metric}</li>
        ))}
      </ul>
      {coverage.unchecked > 0 && (
        <p className="caption-5 unchecked-note">
          Unchecked references rely on dynamic routes or generated exports that
          static analysis cannot verify.
        </p>
      )}
      <Actions data={data} />
      <Coverage coverage={coverage} />
      <Dependencies data={data} />
      <Findings data={data} />
    </motion.article>
  );
}
