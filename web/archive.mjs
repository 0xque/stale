import { createWriteStream, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import tar from "tar-stream";
import { protectedPath, safePath } from "../dist/snapshot.js";

export class ScanError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function repository(input) {
  const match =
    typeof input === "string" &&
    input
      .trim()
      .match(
        /^(?:https:\/\/(?:www\.)?github\.com\/)?([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\/([a-z0-9_.-]{1,100})\/?$/i,
      );
  const name = match && match[2].replace(/\.git$/i, "");
  if (!name || /^\.+$/.test(name))
    throw new ScanError(
      400,
      "Enter a public GitHub repository URL such as https://github.com/0xque/stale.",
    );
  return match[1] + "/" + name;
}

const tooLarge = () =>
  new ScanError(
    413,
    "This repository exceeds the web scan limits. Run npx @0xque/stale scan in a local checkout.",
  );
function limit(bytes, observe) {
  return new Transform({
    transform(chunk, _, done) {
      bytes -= chunk.length;
      if (bytes < 0) return done(tooLarge());
      observe?.(chunk);
      done(null, chunk);
    },
  });
}

export async function download(repo, root, signal, request = fetch) {
  const response = await request(
    "https://codeload.github.com/" + repo + "/tar.gz/HEAD",
    { signal, redirect: "error" },
  );
  if (response.status === 404)
    throw new ScanError(
      404,
      "Repository unavailable. Check the URL and make sure the repository is public and has a commit.",
    );
  if (!response.ok)
    throw new ScanError(
      502,
      "GitHub could not provide this archive. Try again later.",
    );
  const extract = tar.extract();
  let entries = 0;
  extract.on("entry", (header, stream, next) => {
    stream.on("error", next);
    if (++entries > 12000) return next(tooLarge());
    const path = header.name.split("/").slice(1).join("/");
    if (header.type !== "file" || protectedPath(path)) {
      stream.on("end", next);
      stream.resume();
      return;
    }
    if (!safePath(path) || path.length > 2048 || path.split("/").length > 64)
      return next(
        new ScanError(422, "Unsupported archive path. Try scanning locally."),
      );
    try {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      pipeline(stream, createWriteStream(file, { flags: "wx", mode: 0o600 }), {
        signal,
      }).then(() => next(), next);
    } catch (error) {
      next(error);
    }
  });
  // Git archives carry the commit ID in their global pax header.
  let prefix = Buffer.alloc(0);
  await pipeline(
    response.body,
    limit(32 * 1024 ** 2),
    createGunzip(),
    limit(96 * 1024 ** 2, (chunk) => {
      if (prefix.length < 1024)
        prefix = Buffer.concat([
          prefix,
          chunk.subarray(0, 1024 - prefix.length),
        ]);
    }),
    extract,
    { signal },
  );
  const sha = prefix
    .toString("ascii", 512)
    .match(/^\d+ comment=([0-9a-f]{40})\n/)?.[1];
  if (!sha || !entries)
    throw new ScanError(
      502,
      "Could not verify the GitHub snapshot. Try scanning locally.",
    );
  return sha;
}
