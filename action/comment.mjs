import { suggest } from "./suggestions.mjs";
const marker = "<!-- 0xque/stale:report -->";

// Keep repository text inside code spans, even for Markdown filenames.
function literal(text) {
  return (
    "` " +
    text
      .replaceAll("`", "ˋ")
      .replaceAll("@", "@\u200b")
      .replace(/[\r\n]/g, " ") +
    " `"
  );
}

export function renderComment(report, repo, head) {
  const { newConfirmed, review, existing } = report.summary;
  let body = marker + "\n### Stale · Documentation check\n\n";
  if (!report.complete)
    return (
      body +
      "Analysis incomplete at " +
      head.slice(0, 12) +
      ". See the workflow log."
    );
  body += `**${newConfirmed} new confirmed** · ${review} for review · ${existing} existing · ${report.coverage.unchecked} unchecked at ${head.slice(0, 12)}\n`;
  const findings = report.findings.filter(
    (f) => f.classification !== "unchecked" && f.lifecycle !== "existing",
  );
  let shown = 0;
  for (const { claim, classification, message, ruleId } of findings) {
    const { path, startLine } = claim.span;
    const url =
      repo +
      "/blob/" +
      head +
      "/" +
      path.split("/").map(encodeURIComponent).join("/") +
      "#L" +
      startLine;
    const line =
      "\n- [" +
      literal(path + ":" + startLine) +
      "](<" +
      url +
      ">) · " +
      classification +
      " · " +
      literal(ruleId) +
      " — " +
      literal(message.slice(0, 500));
    if (shown >= 50 || body.length + line.length > 58000) break;
    body += line;
    shown++;
  }
  if (shown < findings.length)
    body +=
      "\n\nShowing " +
      shown +
      " of " +
      findings.length +
      " findings. Run Stale locally for all results.";
  return body;
}

export async function updateComment(report, env, token, request = fetch) {
  const {
    GITHUB_API_URL,
    GITHUB_SERVER_URL,
    GITHUB_REPOSITORY,
    STALE_PR,
    STALE_HEAD,
  } = env;
  const signal = AbortSignal.timeout(20000);
  async function api(path, method = "GET", body) {
    const response = await request(
      GITHUB_API_URL + "/repos/" + GITHUB_REPOSITORY + path,
      {
        method,
        signal,
        redirect: "error",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: body && JSON.stringify(body),
      },
    );
    if (!response.ok) throw new Error("GitHub API error");
    return response.json();
  }
  let previous;
  for (let page = 1; ; page++) {
    const comments = await api(
      `/issues/${STALE_PR}/comments?per_page=100&page=${page}`,
    );
    previous = comments.find(
      (c) =>
        c.user?.login === "github-actions[bot]" && c.body?.startsWith(marker),
    );
    if (previous || comments.length < 100) break;
  }
  if (
    !previous &&
    (!report.complete ||
      !(report.summary.newConfirmed || report.summary.review))
  )
    return;
  const body = renderComment(
    report,
    GITHUB_SERVER_URL + "/" + GITHUB_REPOSITORY,
    STALE_HEAD,
  );
  const repairs =
    env.STALE_SUGGESTIONS === "false" ? [] : (report.repairs ?? []);
  if (previous?.body === body && !repairs.length) return;
  if ((await api("/pulls/" + STALE_PR)).head.sha !== STALE_HEAD) return;
  if (!previous)
    await api("/issues/" + STALE_PR + "/comments", "POST", { body });
  else if (previous.body !== body)
    await api("/issues/comments/" + previous.id, "PATCH", { body });
  if (repairs.length) {
    try {
      await suggest(api, STALE_PR, STALE_HEAD, repairs);
    } catch {
      console.warn(
        "::warning::Stale could not post inline suggestions. See the PR report for the broken lines.",
      );
    }
  }
}
