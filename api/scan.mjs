import { ScanError } from "../web/archive.mjs";
import { publicScan } from "../web/service.mjs";

export default async function scan(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Use POST." });
  }
  try {
    return res.status(200).json(await publicScan(req.body));
  } catch (error) {
    if (error instanceof ScanError)
      return res.status(error.status).json({ error: error.message });
    return res.status(500).json({
      error: "The scanner could not complete this request. Try again later.",
    });
  }
}
