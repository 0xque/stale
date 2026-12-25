import type { ScanRequest, ScanResponse } from "../web/types";

export type Fields = {
  url: string;
  base: string;
  head: string;
  compare: boolean;
};

export const empty: Fields = { url: "", base: "", head: "", compare: false };

export type ScanState =
  | { kind: "idle" }
  | { kind: "loading"; request: ScanRequest }
  | { kind: "error"; message: string; target?: "repo" | "compare" }
  | { kind: "complete"; report: ScanResponse };

export const SAMPLE_REPOS = [
  { label: "0xque/stale", url: "0xque/stale" },
  { label: "vuejs/vue", url: "vuejs/vue" },
] as const;

export function sharedFields({ pathname, search }: Location): Fields | null {
  const path = pathname.match(/^\/scan\/([^/]+\/[^/]+)\/?$/);
  if (!path?.[1]) return null;
  const params = new URLSearchParams(search);
  const pr = params.get("pr");
  const url = pr ? "https://github.com/" + path[1] + "/pull/" + pr : path[1];
  const base = params.get("base") || "";
  const head = params.get("head") || params.get("ref") || "";
  return { url, base, head, compare: Boolean(base || head) };
}

const github =
  /^(?:https?:\/\/(?:www\.)?github\.com\/)?([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\/([a-z0-9_.-]{1,100})(?:\/(?:(pull)\/([1-9]\d{0,9})(?:\/(?:files|commits(?:\/[a-f0-9]+)?|checks))?|(?:tree|blob)\/([^?#]+))?)?\/?$/i;
const unsupportedRoute =
  /^(?:https?:\/\/(?:www\.)?github\.com\/)?[^/\s]+\/[^/\s]+\/(issues|actions|releases|discussions|settings|wiki|projects|commits|compare)\b/i;

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

type ParsedInput =
  | {
      ok: true;
      owner: string;
      repo: string;
      pr?: string;
      treeRef?: string | undefined;
      normalizedUrl: string;
    }
  | { ok: false; message: string };

export function normalizeInput(raw: string): ParsedInput {
  const cleaned = raw.trim().split(/[?#]/, 1)[0] ?? "";
  const match = github.exec(cleaned);
  if (!match?.[1] || !match?.[2]) {
    if (unsupportedRoute.test(cleaned)) {
      return {
        ok: false,
        message:
          "Stale scans repositories, tree refs, and pull requests — not GitHub issues, actions, or other tabs.",
      };
    }
    return {
      ok: false,
      message:
        "Enter a public GitHub repo (like 0xque/stale) or paste a repo, tree, or pull request URL.",
    };
  }
  const owner = match[1];
  const repoClean = match[2].replace(/\.git$/i, "");
  if (!repoClean || /^\.*$/.test(repoClean)) {
    return {
      ok: false,
      message:
        "Enter a public GitHub repo (like 0xque/stale) or paste a repo, tree, or pull request URL.",
    };
  }
  if (match[3] && match[4]) {
    return {
      ok: true,
      owner,
      repo: repoClean,
      pr: match[4],
      normalizedUrl: `https://github.com/${owner}/${repoClean}/pull/${match[4]}`,
    };
  }
  let treeRef: string | undefined;
  if (match[5]) {
    const decoded = safeDecode(match[5].replace(/\/+$/, ""));
    if (!decoded) {
      return {
        ok: false,
        message:
          "This URL contains invalid percent-encoding. Check the link and try again.",
      };
    }
    if (decoded.includes("/")) {
      return {
        ok: false,
        message:
          "Tree URLs with slashes are ambiguous (branch vs file path). Paste the repository URL and enter the branch in Compare revisions → Head.",
      };
    }
    treeRef = decoded;
  }
  return {
    ok: true,
    owner,
    repo: repoClean,
    treeRef,
    normalizedUrl: `${owner}/${repoClean}`,
  };
}

export function startScan(fields: Fields): ScanState {
  const parsed = normalizeInput(fields.url);
  if (!parsed.ok) {
    return { kind: "error", target: "repo", message: parsed.message };
  }
  const base = fields.compare ? fields.base.trim() : "";
  const head = fields.compare ? fields.head.trim() : parsed.treeRef || "";
  if (parsed.pr && (base || head)) {
    return {
      kind: "error",
      target: "compare",
      message:
        "A pull request already selects two revisions. Clear Compare revisions or use a repository URL.",
    };
  }
  if (base) {
    return {
      kind: "loading",
      request: { url: parsed.normalizedUrl, base, head: head || "HEAD" },
    };
  }
  return {
    kind: "loading",
    request: head
      ? { url: parsed.normalizedUrl, ref: head }
      : { url: parsed.normalizedUrl },
  };
}

export async function fetchScan(
  request: ScanRequest,
  signal: AbortSignal,
): Promise<ScanState> {
  const response = await fetch("/api/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
  const contentType = response.headers.get("content-type") ?? "";
  let result: ScanResponse | { error: string } | null = null;
  if (contentType.includes("application/json")) {
    try {
      result = (await response.json()) as ScanResponse | { error: string };
    } catch {
      result = null;
    }
  }
  if (result && "error" in result) {
    return { kind: "error", message: result.error };
  }
  if (!response.ok) {
    if (response.status === 429) {
      return {
        kind: "error",
        message:
          "Too many scans right now. Wait a moment or run npx @0xque/stale scan locally.",
      };
    }
    if (response.status >= 500) {
      return {
        kind: "error",
        message: `The scanner service returned an error (${response.status}). Try again shortly or run npx @0xque/stale scan locally.`,
      };
    }
    return {
      kind: "error",
      message: `Scan unavailable (${response.status}). Try again later.`,
    };
  }
  if (
    !result ||
    !result.summary ||
    !result.coverage ||
    !Array.isArray(result.results) ||
    !Array.isArray(result.references)
  ) {
    return {
      kind: "error",
      message: "Unexpected response from the scanner. Try again later.",
    };
  }
  return { kind: "complete", report: result };
}
