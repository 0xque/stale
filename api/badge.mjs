import { publicScan } from "../web/service.mjs";
import { repository, ScanError } from "../web/archive.mjs";

// Only numeric results and fixed strings reach SVG markup.
function svg(label, color) {
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Stale docs: ${label}" width="166" height="20" viewBox="0 0 166 20">
<title>Stale docs: ${label}</title>
<rect width="166" height="20" rx="4" fill="#313131"/>
<path d="M72 0H162Q166 0 166 4V16Q166 20 162 20H72Z" fill="${color}"/>
<g fill="white" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle">
<text x="36" y="14">Stale docs</text><text x="119" y="14">${label}</text></g></svg>`;
}

export default async function badge(req, res) {
  res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).send(svg("unavailable", "#555"));
  }
  try {
    const url = repository(req.query?.repo);
    const ref = req.query?.ref;
    if (!/^[0-9a-f]{40}$/.test(ref) || typeof ref !== "string")
      throw new ScanError(400, "Missing SHA.");
    const { summary, coverage } = await publicScan(
      { url, ref },
      { badge: true },
    );
    const count = summary.newConfirmed;
    const checked = coverage.claims > coverage.unchecked;
    const label = checked ? count + " confirmed" : "no coverage";
    res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400");
    return res
      .status(200)
      .send(svg(label, !checked ? "#555" : count ? "#b2351c" : "#126948"));
  } catch (error) {
    return res
      .status(error instanceof ScanError ? error.status : 500)
      .send(svg("unavailable", "#555"));
  }
}
