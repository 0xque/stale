import { posix } from "node:path";
import { safePath } from "./snapshot.js";
export function linkPath(document: string, target: string) {
  if (/%(?:2f|5c|00)/i.test(target)) return undefined;
  try {
    const decoded = decodeURIComponent(target);
    if (decoded.startsWith("/") || decoded.includes("\\")) return undefined;
    const path = posix
      .normalize(posix.join(posix.dirname(document), decoded))
      .replace(/\/$/, "");
    return path === "." || safePath(path) ? path : undefined;
  } catch {
    return undefined;
  }
}
