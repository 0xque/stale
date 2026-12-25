import { ruleInfo } from "./policy.js";
import type { Report } from "./report.js";

export function sarif(report: Report) {
  const visible = report.findings.filter(
    (f) => f.classification !== "unchecked",
  );
  const rules = [...new Set(visible.map((f) => f.ruleId))].map((id) => ({
    id,
    shortDescription: { text: ruleInfo[id].description },
    help: { text: ruleInfo[id].fix },
    helpUri: "https://github.com/0xque/stale/blob/main/docs/rules.md",
  }));
  const results = visible.map((f) => {
    const { path, startLine, startColumn, endLine, endColumn } = f.claim.span;
    return {
      ruleId: f.ruleId,
      level: f.severity === "error" ? "error" : "warning",
      message: { text: f.message },
      partialFingerprints: { "stale/v1": f.fingerprint },
      locations: [
        {
          physicalLocation: {
            artifactLocation: {
              uri: path.split("/").map(encodeURIComponent).join("/"),
            },
            region: {
              startLine,
              startColumn,
              ...(endLine > startLine || endColumn > startColumn
                ? { endLine, endColumn }
                : {}),
            },
          },
        },
      ],
      properties: { lifecycle: f.lifecycle, classification: f.classification },
    };
  });
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "Stale",
            version: report.toolVersion,
            informationUri: "https://github.com/0xque/stale",
            rules,
          },
        },
        columnKind: "utf16CodeUnits",
        results,
        invocations: [
          {
            executionSuccessful: report.complete,
            exitCode: report.exitCode,
            toolExecutionNotifications: report.diagnostics.map((d) => ({
              level: "error",
              message: { text: d.message },
            })),
          },
        ],
      },
    ],
  };
}
