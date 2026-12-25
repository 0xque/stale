import { analyze, type Analysis } from "./engine.js";
import {
  defaultConfig,
  parsePolicy,
  readPolicy,
  type RuleId,
} from "./policy.js";
import { decode, defaults, Snapshot, type Git } from "./snapshot.js";

export type TraceRequest = { path: string; line: number; limit: number };
export type Trace = {
  commit: string;
  parent?: string;
  subject: string;
  path: string;
  line: number;
  ruleId: RuleId;
  reason: "introduced" | "regression";
  message: string;
};

// A reference can break, recover and break again. Walk first parents in
// reverse time so we never rely on a monotonic "broken" predicate.
export function traceHistory(
  git: Git,
  ref: string,
  rules: RuleId[],
  request: TraceRequest,
  setDeadline: (seconds: number) => void,
): Trace {
  const { path, line, limit } = request;
  const oid = git.commit(ref);
  const ids = decode(
    git.read(["rev-list", "--first-parent", "--max-count=" + (limit + 1), oid]),
  )
    .trim()
    .split("\n");
  const commit = (id: string) =>
    new Snapshot(git.root, "commit", id, git, defaults, id);
  const head = commit(oid);
  const policy = parsePolicy(readPolicy(head, defaultConfig), "trace-head");
  setDeadline(policy.limits.timeoutSeconds);
  head.setLimits(policy.limits);
  const rows = (analysis: Analysis) =>
    analysis.results.filter(
      (row) =>
        row.claim.span.path === path &&
        row.claim.span.startLine === line &&
        row.result.state === "invalid",
    );
  const selected = (analysis: Analysis) => {
    const matches = rows(analysis);
    if (matches.length > 1)
      throw new Error(
        "Several broken claims share this line. Select one with --rule.",
      );
    return matches[0];
  };
  const atHead = analyze(head, policy, rules);
  let target = selected(atHead);
  let current = head;
  let row = target;
  const finish = (broken: NonNullable<typeof row>, parent?: string): Trace => ({
    commit: current.id,
    ...(parent ? { parent } : {}),
    subject: decode(
      git.read([
        "show",
        "--no-patch",
        "--no-show-signature",
        "--format=%s",
        current.id,
      ]),
    )
      .trim()
      .slice(0, 500),
    ruleId: broken.ruleId,
    path,
    line: broken.claim.span.startLine,
    message: broken.result.message,
    reason: parent ? "regression" : "introduced",
  });
  const ambiguity = () =>
    new Error(
      "History cannot identify a unique, verified transition for this claim.",
    );
  for (let index = 1; index < ids.length; index++) {
    const previous = commit(ids[index]!);
    previous.setLimits(policy.limits);
    // Some removals have no standalone failure: they require a declaration
    // present in the earlier snapshot. Test that evidence against HEAD too.
    if (!target) target = selected(analyze(head, policy, rules, previous));
    if (!target) {
      current = previous;
      continue;
    }
    const key = target.key;
    const matching = (analysis: Analysis) => {
      const matches = analysis.results.filter(
        (candidate) => candidate.key === key,
      );
      if (matches.length > 1) throw ambiguity();
      return matches[0];
    };
    if (!row) row = matching(analyze(current, policy, rules, previous));
    if (row?.result.state !== "invalid") throw ambiguity();
    const before = analyze(previous, policy, rules);
    const prior = matching(before);
    if (prior?.result.state === "valid") return finish(row, previous.id);
    if (!prior) {
      if (before.unavailableDocs.has(path)) throw ambiguity();
      return { ...finish(row), parent: previous.id };
    }
    if (prior.result.state !== "invalid") throw ambiguity();
    row = prior;
    current = previous;
  }
  if (!target || !row)
    throw new Error(
      "No broken claim found on that line within the selected history.",
    );
  if (
    ids.length > limit ||
    decode(git.read(["rev-parse", "--is-shallow-repository"])).trim() === "true"
  )
    throw new Error(
      "History is incomplete. Increase --limit or fetch more history.",
    );
  return finish(row);
}
