import { useMemo, useState } from "react";
import type { ScanReference, ScanResponse } from "../web/types";

export type Snapshot = { repo: string; sha: string };
export const format = new Intl.NumberFormat("en").format;

export function count(n: number, unit: string) {
  return format(n) + " " + unit + (n === 1 ? "" : "s");
}

export const names: Record<string, string> = {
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

export function Line({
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
    </a>
  );
}

const columns = [
  ["claims", "Total"],
  ["valid", "Valid"],
  ["confirmed", "Broken"],
  ["unchecked", "Unchecked"],
] as const;

export function Coverage({ coverage }: { coverage: ScanResponse["coverage"] }) {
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
                    <td
                      key={key}
                      className={
                        key === "confirmed" && rule[key] > 0
                          ? "data bad"
                          : "data"
                      }
                      data-label={title}
                    >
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
        references could not be verified statically in this snapshot (dynamic
        routes, generated exports, or ambiguous commands).
      </p>
    </details>
  );
}

export function Dependencies({ data }: { data: ScanResponse }) {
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
              <li
                className="body-6"
                key={
                  link.ruleId +
                  ":" +
                  link.path +
                  ":" +
                  (link.line ?? 0) +
                  ":" +
                  index
                }
              >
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
