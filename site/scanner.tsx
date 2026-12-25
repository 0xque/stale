import { useEffect, useState, useRef } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { ScanResponse, ScanRequest } from "../web/types";
import { Report, reportTitle } from "./report";
import { EASE_OUT, Icon, TAP } from "./ui";

type Fields = { url: string; base: string; head: string; compare: boolean };
const empty: Fields = { url: "", base: "", head: "", compare: false };
type ScanState =
  | { kind: "idle" }
  | { kind: "loading"; request: ScanRequest }
  | { kind: "error"; message: string; invalidRepo?: boolean }
  | { kind: "complete"; report: ScanResponse };

function sharedFields({ pathname, search }: Location): Fields | null {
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
  /^(?:https:\/\/(?:www\.)?github\.com\/)?([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\/([a-z0-9_.-]{1,100})(?:\/pull\/([1-9]\d{0,9})(?:\/(?:files|commits|checks))?)?\/?$/i;
function startScan(fields: Fields): ScanState {
  const input = fields.url.trim();
  const match = github.exec(input);
  if (!match?.[2] || /^\.*$/.test(match[2].replace(/\.git$/i, ""))) {
    return {
      kind: "error",
      invalidRepo: true,
      message:
        "Enter a public GitHub repo such as 0xque/stale or paste a pull request URL.",
    };
  }
  const url = match[3]
    ? input.replace(/\/(files|commits|checks)\/?$/i, "")
    : input;
  const base = fields.compare ? fields.base.trim() : "";
  const head = fields.compare ? fields.head.trim() : "";
  if (match[3] && (base || head))
    return {
      kind: "error",
      message:
        "A pull request already selects two revisions. Close Compare revisions or use a repository URL.",
    };
  if (base)
    return { kind: "loading", request: { url, base, head: head || "HEAD" } };
  return { kind: "loading", request: head ? { url, ref: head } : { url } };
}

async function fetchScan(
  request: ScanRequest,
  signal: AbortSignal,
): Promise<ScanState> {
  const response = await fetch("/api/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
  const result: ScanResponse | { error: string } = await response.json();
  if ("error" in result) return { kind: "error", message: result.error };
  if (
    !response.ok ||
    !result.summary ||
    !result.coverage ||
    !Array.isArray(result.results) ||
    !Array.isArray(result.references)
  ) {
    return { kind: "error", message: "Scan unavailable. Try again later." };
  }
  return { kind: "complete", report: result };
}

function statusText(state: ScanState) {
  switch (state.kind) {
    case "idle":
      return "";
    case "error":
      return state.message;
    case "loading":
      return "Reading GitHub snapshots and checking references…";
    case "complete":
      return reportTitle(state.report) + " in " + state.report.repo;
  }
}

function Skeleton() {
  return (
    <div className="report skeleton" aria-hidden="true">
      <div />
      <div />
      <div />
      <div />
      <div />
    </div>
  );
}

export function Scanner() {
  const [fields, setFields] = useState(empty);
  const [state, setState] = useState<ScanState>({ kind: "idle" });
  const form = useRef<HTMLFormElement>(null);
  const repo = useRef<HTMLInputElement>(null);
  const loading = state.kind === "loading";
  const failed = state.kind === "error";

  useEffect(() => {
    const shared = sharedFields(window.location);
    if (shared) {
      setFields(shared);
      setState(startScan(shared));
    }
  }, []);
  useEffect(() => {
    if (state.kind !== "loading") return;
    form.current?.scrollIntoView({ block: "start" });
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(65000),
    ]);
    fetchScan(state.request, signal)
      .then((next) => {
        if (!controller.signal.aborted) setState(next);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setState({
            kind: "error",
            message:
              "Could not complete this scan. Try again or run the CLI locally.",
          });
      });
    return () => controller.abort();
  }, [state]);

  function edit(changes: Partial<Fields>) {
    const shared = location.pathname.startsWith("/scan/");
    if (shared) history.replaceState(null, "", "/");
    setState({ kind: "idle" });
    setFields((current) => ({
      ...(shared && changes.url !== undefined ? empty : current),
      ...changes,
    }));
  }
  function reset() {
    edit({ ...empty, url: fields.url });
    repo.current?.focus();
    repo.current?.select();
  }
  return (
    <>
      <form
        id="scan"
        ref={form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (loading) return;
          const next = startScan(fields);
          if (next.kind === "error" && next.invalidRepo) repo.current?.focus();
          setState(next);
        }}
      >
        <div className="scan-input">
          <Icon name="github-logo" />
          <label htmlFor="repo" className="sr">
            Public GitHub repository or pull request URL
          </label>
          <input
            className="body-3"
            id="repo"
            type="text"
            name="repo"
            ref={repo}
            required
            maxLength={256}
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
            placeholder="GitHub repo or pull request URL"
            aria-describedby="scope status"
            aria-invalid={failed && state.invalidRepo ? true : undefined}
            readOnly={loading}
            value={fields.url}
            onChange={(event) => edit({ url: event.target.value })}
          />
          <motion.button
            type="submit"
            className="primary button-md"
            disabled={loading}
            whileTap={TAP}
          >
            <span>{loading ? "Scanning…" : "Scan repo"}</span>
            <Icon name="arrow-right" />
          </motion.button>
        </div>
        <div className="options caption-2">
          <span id="scope">No login or install</span>
          <motion.button
            className="button-sm"
            type="button"
            id="revision-toggle"
            aria-expanded={fields.compare}
            aria-controls="revisions"
            disabled={loading}
            whileTap={TAP}
            onClick={() => setFields({ ...fields, compare: !fields.compare })}
          >
            <Icon name="git-diff" small />
            Compare revisions
            <Icon name="caret-down" small className="caret" />
          </motion.button>
        </div>
        <AnimatePresence initial={false}>
          {fields.compare && (
            <motion.div
              className="revisions-motion"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.3, ease: EASE_OUT }}
            >
              <fieldset id="revisions" disabled={loading}>
                <legend className="sr">Revisions to scan</legend>
                <p className="caption-2">
                  Use branches, tags or commits. Leave the base blank to scan
                  one revision.
                </p>
                {(["base", "head"] as const).map((key, idx) => (
                  <motion.label
                    className="title-4"
                    key={key}
                    htmlFor={key}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: 0.24,
                      delay: 0.05 + idx * 0.05,
                      ease: EASE_OUT,
                    }}
                  >
                    {key === "base" ? "Base" : "Head"}
                    <input
                      id={key}
                      className="body-3"
                      name={key}
                      value={fields[key]}
                      onChange={(event) => edit({ [key]: event.target.value })}
                      placeholder={key === "base" ? "Optional" : "HEAD"}
                      autoCapitalize="off"
                      spellCheck={false}
                      autoComplete="off"
                      maxLength={160}
                    />
                  </motion.label>
                ))}
              </fieldset>
            </motion.div>
          )}
        </AnimatePresence>
        <noscript>
          <p>
            Enable JavaScript to scan online, or{" "}
            <a href="#install">scan locally</a>.
          </p>
        </noscript>
      </form>
      <p
        className={
          state.kind === "complete" ? "sr" : failed ? "body-2 error" : "body-2"
        }
        id="status"
        role="status"
      >
        {statusText(state)}
      </p>
      <div id="results" aria-busy={loading}>
        {loading && <Skeleton />}
        {state.kind === "complete" && (
          <Report data={state.report} reset={reset} />
        )}
      </div>
    </>
  );
}
