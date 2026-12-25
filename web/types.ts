import type { Report } from "../src/report.js";
import type { Finding } from "../src/engine.js";

export type ScanRequest = {
  url: string;
  ref?: string;
  base?: string;
  head?: string;
};

export type ScanFinding = Pick<Finding, "ruleId" | "message" | "lifecycle"> & {
  path: string;
  line: number;
  classification: "confirmed" | "review";
  fix?: string;
  source?: { path: string; line?: number };
};

export type ScanReference = {
  path: string;
  line: number;
  source: string;
  ruleId: Finding["ruleId"];
  detail: string;
  state: "invalid" | "valid";
};

export type ScanResponse = Pick<Report, "summary" | "coverage"> & {
  repo: string;
  sha: string;
  baseSha?: string;
  pr?: number;
  results: ScanFinding[];
  references: ScanReference[];
  referencesTruncated: boolean;
  patch?: string;
};
