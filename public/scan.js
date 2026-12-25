const form = document.querySelector("#scan");
const submit = form.querySelector("button");
const field = form.querySelector("input");
const status = document.querySelector("#status");
const output = document.querySelector("#results");

function show({ repo, sha, summary, coverage, results }) {
  const { documents, claims, unchecked, skippedDocuments } = coverage;
  const count = summary.newConfirmed + summary.review;
  const title = count
    ? count + (count === 1 ? " issue" : " issues")
    : claims === unchecked
      ? "No supported claims checked"
      : "No issues found in checked claims";
  status.textContent = title + " · " + repo + " @ " + sha.slice(0, 7);
  const stats = document.createElement("div");
  stats.className = "muted";
  stats.textContent = `${documents} docs · ${claims} claims · ${unchecked} unchecked · ${skippedDocuments} docs skipped`;
  output.append(stats);
  for (const { path, line, message, classification, ruleId } of results) {
    const item = document.createElement("div");
    item.className = "finding";
    const link = document.createElement("a");
    link.className = "mono";
    link.href =
      "https://github.com/" +
      repo +
      "/blob/" +
      sha +
      "/" +
      path.split("/").map(encodeURIComponent).join("/") +
      "#L" +
      line;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = path + ":" + line;
    const info = document.createElement("span");
    info.className = "muted mono";
    info.textContent = " · " + classification + " · " + ruleId;
    item.append(link, info, document.createElement("br"), message);
    output.append(item);
  }
  if (results.length < count)
    output.append(
      "Showing the first " +
        results.length +
        ". Run the CLI locally for all findings.",
    );
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  output.replaceChildren();
  status.textContent = "Scanning the default branch…";
  submit.disabled = field.readOnly = true;
  try {
    const response = await fetch("/api/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: field.value.trim() }),
      signal: AbortSignal.timeout(60000),
    });
    const data = await response.json();
    if (response.ok) show(data);
    else
      status.textContent = data.error || "Scan unavailable. Try again later.";
  } catch {
    status.textContent =
      "Couldn’t complete this scan. Try again or run the CLI locally.";
  } finally {
    submit.disabled = field.readOnly = false;
  }
});
