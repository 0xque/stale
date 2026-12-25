const marker = "<!-- 0xque/stale:suggestions -->";

function addedLines(patch) {
  let head;
  const added = new Map();
  for (const line of patch.split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      head = Number(hunk[1]);
      continue;
    }
    if (head === undefined) continue;
    if (line.startsWith("+"))
      added.set(head++, line.slice(1).replace(/\r$/, ""));
    else if (line.startsWith(" ")) head++;
  }
  return added;
}

// Keep feedback on unchanged docs in the conversation. Only add an inline
// suggestion when the exact source line is part of this revision's patch.
export async function suggest(api, pr, sha, repairs) {
  const prefix = "/pulls/" + pr;
  const pending = new Map(repairs.map(({ path, lines }) => [path, lines]));
  const comments = [];
  async function* pages(endpoint) {
    for (let page = 1; page <= 30; page++) {
      const rows = await api(
        prefix + "/" + endpoint + "?per_page=100&page=" + page,
      );
      yield* rows;
      if (rows.length < 100) return;
    }
  }
  for await (const file of pages("files")) {
    const lines = pending.get(file.filename);
    if (!lines) continue;
    pending.delete(file.filename);
    const added = addedLines(file.patch ?? "");
    for (const { line, before, after } of lines) {
      if (
        added.get(line) !== before ||
        /\r|\n|```/.test(after) ||
        after.length > 2000
      )
        continue;
      comments.push({
        path: file.filename,
        line,
        side: "RIGHT",
        body: "```suggestion\n" + after + "\n```",
      });
      if (comments.length === 10) break;
    }
    if (comments.length === 10 || !pending.size) break;
  }
  if (!comments.length) return;
  for await (const review of pages("reviews")) {
    if (
      review.user?.login === "github-actions[bot]" &&
      review.commit_id === sha &&
      review.body?.startsWith(marker)
    )
      return;
  }
  if ((await api(prefix)).head.sha !== sha) return;
  await api(prefix + "/reviews", "POST", {
    commit_id: sha,
    event: "COMMENT",
    body: marker + "\nStale verified these link targets against this commit.",
    comments,
  });
}
