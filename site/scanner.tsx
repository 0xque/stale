import { useEffect, useState, useRef } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Report, reportTitle } from "./report";
import {
  empty,
  fetchScan,
  normalizeInput,
  SAMPLE_REPOS,
  sharedFields,
  startScan,
  type Fields,
  type ScanState,
} from "./scan-input";
import { EASE_OUT, Icon, TAP } from "./ui";

function Skeleton() {
  return (
    <div className="report skeleton" aria-hidden="true">
      <div className="sk-row sk-rev" />
      <div className="sk-row sk-title" />
      <div className="sk-chips">
        <span />
        <span />
        <span />
      </div>
      <div className="sk-actions">
        <span />
        <span />
      </div>
      <div className="sk-box" />
      <div className="sk-box" />
    </div>
  );
}

export function Scanner() {
  const [fields, setFields] = useState(empty);
  const [state, setState] = useState<ScanState>({ kind: "idle" });
  const [elapsed, setElapsed] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const repo = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loading = state.kind === "loading";
  const failed = state.kind === "error";
  const parsed = normalizeInput(fields.url);
  const parsedPr = parsed.ok && Boolean(parsed.pr);

  useEffect(() => {
    const shared = sharedFields(window.location);
    if (shared) {
      setFields(shared);
      setState(startScan(shared));
    }
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && loading) {
        if (document.querySelector("dialog[open]")) return;
        abortRef.current?.abort();
        setState({ kind: "idle" });
        repo.current?.focus();
        return;
      }
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        loading ||
        target?.isContentEditable ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? "") ||
        document.getElementById("toggle")?.getAttribute("aria-expanded") ===
          "true"
      ) {
        return;
      }
      event.preventDefault();
      repo.current?.focus();
      repo.current?.select();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [loading]);

  useEffect(() => {
    if (state.kind !== "loading") {
      setElapsed(0);
      return;
    }
    form.current?.scrollIntoView({ block: "start" });
    const started = Date.now();
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - started) / 1000));
    }, 500);
    const controller = new AbortController();
    abortRef.current = controller;
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(65000),
    ]);
    fetchScan(state.request, signal)
      .then((next) => {
        if (!controller.signal.aborted) setState(next);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const timedOut =
          err instanceof DOMException && err.name === "TimeoutError";
        setState({
          kind: "error",
          message: timedOut
            ? "Scan timed out after 65s. Try a smaller ref or run npx @0xque/stale scan locally."
            : "Could not reach the scanner. Check your connection or run npx @0xque/stale scan locally.",
        });
      });
    return () => {
      clearInterval(timer);
      controller.abort();
      abortRef.current = null;
    };
  }, [state]);

  function edit(changes: Partial<Fields>) {
    if (location.pathname.startsWith("/scan/")) {
      history.replaceState(null, "", "/");
    }
    setState({ kind: "idle" });
    setFields((current) => ({ ...current, ...changes }));
  }

  function clearRevisions() {
    setState((curr) => (curr.kind === "error" ? { kind: "idle" } : curr));
    setFields((current) => ({
      ...current,
      compare: false,
      base: "",
      head: "",
    }));
  }

  function toggleCompare() {
    if (fields.compare) clearRevisions();
    else {
      setState((curr) => (curr.kind === "error" ? { kind: "idle" } : curr));
      setFields((current) => ({ ...current, compare: true }));
    }
  }

  function cancelScan() {
    abortRef.current?.abort();
    setState({ kind: "idle" });
    repo.current?.focus();
  }

  function runSample(url: string) {
    if (location.pathname.startsWith("/scan/")) {
      history.replaceState(null, "", "/");
    }
    const nextFields = { ...empty, url };
    setFields(nextFields);
    setState(startScan(nextFields));
  }

  function reset() {
    if (location.pathname.startsWith("/scan/")) {
      history.replaceState(null, "", "/");
    }
    setState({ kind: "idle" });
    repo.current?.focus();
    repo.current?.select();
  }

  const stageLabel =
    elapsed < 4
      ? "Fetching GitHub archive…"
      : "Checking docs against source files…";

  return (
    <>
      <form
        id="scan"
        ref={form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (loading) return;
          const submitFields =
            fields.compare && !fields.base.trim() && !fields.head.trim()
              ? { ...fields, compare: false }
              : fields;
          if (submitFields !== fields) setFields(submitFields);
          const next = startScan(submitFields);
          if (next.kind === "error" && next.target === "repo") {
            repo.current?.focus();
          }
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
            placeholder="0xque/stale or GitHub PR URL"
            aria-describedby={
              failed && state.target === "repo" ? "scope status" : "scope"
            }
            aria-invalid={failed && state.target === "repo" ? true : undefined}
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
            {loading && <span className="spinner" aria-hidden="true" />}
            <span>{loading ? "Scanning…" : "Scan repo"}</span>
            {!loading && <Icon name="arrow-right" />}
          </motion.button>
        </div>
        <div className="options caption-2">
          <span id="scope">No login · Never runs your code</span>
          <motion.button
            className="button-sm"
            type="button"
            id="revision-toggle"
            aria-expanded={fields.compare}
            aria-controls="revisions"
            aria-describedby={
              failed && state.target === "compare" ? "status" : undefined
            }
            aria-invalid={
              failed && state.target === "compare" ? true : undefined
            }
            disabled={loading}
            whileTap={TAP}
            onClick={toggleCompare}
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
              transition={{ duration: 0.28, ease: EASE_OUT }}
            >
              <fieldset id="revisions" disabled={loading}>
                <legend className="sr">Revisions to scan</legend>
                <p className="caption-2">
                  {parsedPr
                    ? "Pull requests already compare two revisions. Remove the PR path to override base/head."
                    : "Use branches, tags or commits. Leave base blank to scan one revision."}
                </p>
                {(["base", "head"] as const).map((key, idx) => (
                  <motion.label
                    className="title-4"
                    key={key}
                    htmlFor={key}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: 0.22,
                      delay: 0.04 + idx * 0.04,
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
        {(state.kind === "idle" || failed) && (
          <div className="samples caption-2" aria-label="Example repositories">
            <span>{fields.compare ? "Try default branch:" : "Try:"}</span>
            {SAMPLE_REPOS.map((sample) => (
              <button
                key={sample.url}
                type="button"
                className="sample-chip data"
                onClick={() => runSample(sample.url)}
              >
                <span className="sample-pill">{sample.label}</span>
              </button>
            ))}
          </div>
        )}
        <noscript>
          <p>
            Enable JavaScript to scan online, or{" "}
            <a href="#install">scan locally</a>.
          </p>
        </noscript>
      </form>
      <div
        className={
          state.kind === "complete"
            ? "sr"
            : failed
              ? "status-bar body-5 error"
              : loading
                ? "status-bar body-5"
                : "sr"
        }
        id="status"
      >
        {loading ? (
          <>
            <span>
              <span role="status" aria-live="polite">
                {stageLabel}
              </span>{" "}
              <span className="data elapsed" aria-hidden="true">
                {elapsed}s
              </span>
            </span>
            <button
              type="button"
              className="button-sm cancel-scan"
              onClick={cancelScan}
            >
              Cancel
            </button>
          </>
        ) : failed ? (
          <>
            <span className="status-msg" role="alert">
              <span className="error-mark" aria-hidden="true">
                !
              </span>
              <span>{state.message}</span>
            </span>
            {state.target === "compare" && (
              <button
                type="button"
                className="button-sm cancel-scan"
                onClick={clearRevisions}
              >
                Clear revisions
              </button>
            )}
          </>
        ) : state.kind === "complete" ? (
          <span role="status" aria-live="polite">
            {reportTitle(state.report) + " in " + state.report.repo}
          </span>
        ) : (
          ""
        )}
      </div>
      <div id="results" aria-busy={loading}>
        {loading && <Skeleton />}
        {state.kind === "complete" && (
          <Report data={state.report} reset={reset} />
        )}
      </div>
    </>
  );
}
