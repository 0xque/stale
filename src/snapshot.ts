import { spawnSync } from "node:child_process";
import {
  accessSync,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import {
  delimiter,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { createHash } from "node:crypto";

export const defaults = {
  maxFileBytes: 2 * 1024 * 1024,
  maxTotalBytes: 200 * 1024 * 1024,
  maxFiles: 500_000,
  timeoutSeconds: 120,
};
export type Limits = typeof defaults;
type Kind = "commit" | "index" | "worktree" | "directory";
type Entry = { mode: string; oid?: string; sparse?: boolean };
const validOid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
export const decode = (bytes: Uint8Array) => utf8.decode(bytes);
const errno = (error: unknown) => (error as NodeJS.ErrnoException)?.code;
const missing = (error: unknown) =>
  errno(error) === "ENOENT" || errno(error) === "ENOTDIR";

export function safePath(path: string) {
  return (
    !!path &&
    !path.includes("\\") &&
    !path.includes("\0") &&
    !(process.platform === "win32" && path.includes(":")) &&
    !/^[A-Za-z]:/.test(path) &&
    !path.split("/").some((part) => !part || part === "." || part === "..")
  );
}

export function protectedPath(path: string) {
  return path
    .toLowerCase()
    .split("/")
    .some(
      (part) =>
        /^(?:\.git|node_modules|\.aws|\.ssh|\.gnupg|\.npmrc|\.netrc|\.pypirc|\.git-credentials|\.docker|\.kube|secrets?|credentials?)$/.test(
          part,
        ) ||
        /^\.env(?:\.|$)/.test(part) ||
        /(?:\.(?:pem|key|p12|pfx|jks|keystore)$|^id_(?:rsa|ed25519|ecdsa|dsa)$)/.test(
          part,
        ),
    );
}

export function generatedPath(path: string) {
  return path
    .split("/")
    .some((part) =>
      /^(?:dist|build|out|coverage|\.next|\.nuxt|\.cache|\.turbo|\.vite|\.output|vendor)$/i.test(
        part,
      ),
    );
}

export class Git {
  private readonly env: NodeJS.ProcessEnv;
  private readonly executable: string;

  constructor(readonly root: string) {
    this.env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)),
    );
    const pathKey =
      Object.keys(this.env).find((key) => key.toLowerCase() === "path") ??
      "PATH";
    const outsideRoot = (path: string) => {
      const local = relative(this.root, path);
      return (
        isAbsolute(local) || local === ".." || local.startsWith(".." + sep)
      );
    };
    const search = (this.env[pathKey] ?? "")
      .split(delimiter)
      .filter(isAbsolute)
      .filter(outsideRoot);
    this.env[pathKey] = search.join(delimiter);
    let executable: string | undefined;
    for (const directory of search) {
      try {
        const file = realpathSync(
          join(directory, process.platform === "win32" ? "git.exe" : "git"),
        );
        if (!outsideRoot(file) || !statSync(file).isFile()) continue;
        accessSync(file, constants.X_OK);
        executable = file;
        break;
      } catch {
        // Continue searching the inherited absolute PATH.
      }
    }
    if (!executable)
      throw new Error(
        "Git is required but was not found outside the analysis root.",
      );
    this.executable = executable;
    Object.assign(this.env, {
      LC_ALL: "C",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
      GIT_OPTIONAL_LOCKS: "0",
      GIT_NO_REPLACE_OBJECTS: "1",
      GIT_GRAFT_FILE: process.platform === "win32" ? "NUL" : "/dev/null",
      GIT_NO_LAZY_FETCH: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_PROTOCOL_FROM_USER: "0",
      GIT_ALLOW_PROTOCOL: "",
    });
  }

  private run(args: string[], input?: Buffer, maxBuffer = 128 * 1024 * 1024) {
    const result = spawnSync(
      this.executable,
      [
        "-C",
        this.root,
        "--work-tree=" + this.root,
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.untrackedCache=false",
        "-c",
        "core.ignoreCase=false",
        "-c",
        "protocol.allow=never",
        "--no-pager",
        ...args,
      ],
      { env: this.env, input, maxBuffer, timeout: 20_000, windowsHide: true },
    );
    if (result.error || result.signal || result.status === null) {
      throw new Error(
        errno(result.error) === "ENOENT"
          ? "Git is required but was not found."
          : "Git subprocess exceeded a resource limit or could not start.",
      );
    }
    return result;
  }

  read(args: string[], input?: Buffer, maxBuffer?: number) {
    const result = this.run(args, input, maxBuffer);
    if (result.status !== 0)
      throw new Error("Git command failed: " + args[0] + ".");
    return result.stdout;
  }

  commit(ref: string) {
    if (!ref || ref.length > 1024 || /[\u0000-\u001f\u007f]/.test(ref))
      throw new Error("Invalid Git commit reference.");
    const oid = decode(
      this.read([
        "rev-parse",
        "--verify",
        "--end-of-options",
        ref + "^{commit}",
      ]),
    ).trim();
    if (!validOid.test(oid))
      throw new Error("Git did not return a full commit ID.");
    return oid;
  }

  unborn() {
    const ref = this.run(["symbolic-ref", "--quiet", "HEAD"]);
    if (ref.status !== 0) return false;
    const branch = decode(ref.stdout).trim();
    return (
      branch.startsWith("refs/heads/") &&
      this.run(["show-ref", "--verify", "--quiet", "--", branch]).status === 1
    );
  }

  mergeBase(base: string, head: string) {
    const result = this.run(["merge-base", base, head]);
    if (result.status !== 0)
      throw new Error(
        "Git merge base is unavailable. Verify that the required history is present.",
      );
    const oid = decode(result.stdout).trim();
    if (!validOid.test(oid)) throw new Error("Git merge base is unavailable.");
    return oid;
  }

  ignored(path: string) {
    const result = this.run(
      ["check-ignore", "--no-index", "--stdin", "-z"],
      Buffer.from(path + "\0"),
    );
    if (result.status !== 0 && result.status !== 1)
      throw new Error("Git could not verify ignore eligibility.");
    return result.status === 0;
  }

  index() {
    const entries = new Map<string, Entry>();
    for (const line of records(
      this.read(["ls-files", "-t", "--stage", "-z"]),
    )) {
      const match = /^([A-Z]) (\d+) ([a-f0-9]+) ([0-3])\t([^]*)$/.exec(line);
      if (!match) throw new Error("Cannot parse Git index entry.");
      const [, status, mode, oid, stage, path] = match as unknown as [
        string,
        string,
        string,
        string,
        string,
        string,
      ];
      if (stage !== "0")
        throw new Error("Git index contains unmerged entries.");
      if (!validOid.test(oid))
        throw new Error("Git index object ID is invalid.");
      addEntry(entries, path, {
        mode,
        oid,
        ...(status === "S" ? { sparse: true } : {}),
      });
    }
    return entries;
  }

  intentToAdd() {
    const paths: string[] = [];
    const output = this.read(["ls-files", "--debug", "-z"]);
    const decoder =
      /^(?:  ctime: [^\n]*\n  mtime: [^\n]*\n  dev: [^\n]*\n  uid: [^\n]*\n  size: [^\n]*?flags: ([0-9a-f]+)\n)/;
    for (let offset = 0; offset < output.length;) {
      const end = output.indexOf(0, offset);
      const flags =
        end < 0
          ? null
          : decoder.exec(output.toString("ascii", end + 1, end + 512));
      if (!flags?.[1]) throw new Error("Git could not verify index flags.");
      if (parseInt(flags[1], 16) & 0x20000000)
        paths.push(decode(output.subarray(offset, end)));
      offset = end + 1 + flags[0].length;
    }
    return paths;
  }

  inventory(kind: Kind, id: string, limits: Limits) {
    if (kind === "index") {
      const entries = this.index();
      for (const path of this.intentToAdd()) {
        if (entries.has(path)) entries.set(path, { mode: "unknown" });
      }
      return entries;
    }
    if (kind === "commit") {
      const entries = new Map<string, Entry>();
      for (const line of records(this.read(["ls-tree", "-r", "-z", id]))) {
        const match = /^(\d+) (?:blob|commit) ([a-f0-9]+)\t([^]*)$/.exec(line);
        if (!match) throw new Error("Cannot parse Git tree entry.");
        const [, mode, oid, path] = match as unknown as [
          string,
          string,
          string,
          string,
        ];
        if (!validOid.test(oid))
          throw new Error("Git tree object ID is invalid.");
        addEntry(entries, path, { mode, oid });
      }
      return entries;
    }
    const entries = new Map<string, Entry>();
    const tracked = this.index();
    for (const line of records(
      this.read([
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "-z",
      ]),
    )) {
      if (entries.has(line) || protectedPath(line)) continue;
      if (!safePath(line))
        throw new Error("Snapshot contains an unsupported repository path.");
      const info = physical(this.root, line);
      const item = tracked.get(line);
      const mode = item?.mode;
      if (mode === "160000") entries.set(line, { mode });
      else if (info) entries.set(line, { mode: physicalMode(info) });
      else if (item?.sparse) entries.set(line, { mode: "unknown" });
      if (entries.size > limits.maxFiles)
        throw new Error("Snapshot file limit exceeded.");
    }
    return entries;
  }
}

function records(bytes: Buffer) {
  if (!bytes.length) return [];
  if (bytes[bytes.length - 1] !== 0)
    throw new Error("Git inventory is truncated.");
  return decode(bytes.subarray(0, -1)).split("\0");
}

function addEntry(entries: Map<string, Entry>, path: string, entry: Entry) {
  if (protectedPath(path)) return;
  if (!safePath(path))
    throw new Error("Snapshot contains an unsupported repository path.");
  entries.set(path, entry);
}

function physicalMode(info: NonNullable<ReturnType<typeof lstatSync>>) {
  if (info.isSymbolicLink()) return "unknown";
  if (info.isDirectory()) return "directory";
  return info.isFile() ? "100644" : "unknown";
}

function physical(root: string, path: string) {
  let current = root;
  const parts = path.split("/");
  try {
    for (const [index, part] of parts.entries()) {
      current = join(current, part);
      const stat = lstatSync(current);
      if (stat.isSymbolicLink() || index === parts.length - 1) return stat;
      if (!stat.isDirectory()) return undefined;
    }
  } catch (error) {
    if (!missing(error))
      throw new Error("A snapshot path could not be inspected.");
  }
  return undefined;
}

function directoryInventory(root: string, limits: Limits) {
  const entries = new Map<string, Entry>();
  const pending = [""];
  while (pending.length) {
    const folder = pending.pop()!;
    for (const name of readdirSync(join(root, folder)).sort()) {
      const path = folder ? folder + "/" + name : name;
      if (protectedPath(path)) continue;
      if (!safePath(path))
        throw new Error("Snapshot contains an unsupported repository path.");
      const stat = physical(root, path);
      if (!stat) throw new Error("Directory changed during inventory.");
      const mode = physicalMode(stat);
      entries.set(path, { mode });
      if (mode === "directory" && !generatedPath(path)) pending.push(path);
      if (path.split("/").length > 64 || entries.size > limits.maxFiles)
        throw new Error("Snapshot inventory limit exceeded.");
    }
  }
  return entries;
}

const signatures = (entries: Map<string, Entry>) =>
  JSON.stringify([...entries].sort(([a], [b]) => order(a, b)));

export const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function fileSignature(stat: NonNullable<ReturnType<typeof statSync>>) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":");
}

export function fileMarker(root: string, path: string) {
  if (!safePath(path) || protectedPath(path) || generatedPath(path)) return;
  const stat = physical(root, path);
  if (!stat?.isFile() || realpathSync(join(root, path)) !== join(root, path))
    return;
  return createHash("sha256").update(fileSignature(stat)).digest("hex");
}

const regular = (entry: Entry) => /^100[67]/.test(entry.mode);

export class Snapshot {
  readonly files: string[];
  readonly entries: Map<string, Entry>;
  private readonly directoryNames = new Set<string>();
  private readonly spellings = new Map<
    string,
    Map<string, string | undefined>
  >();
  private readonly blobs = new Map<string, string | undefined>();
  private readonly texts = new Map<string, string | undefined>();
  private readonly reads = new Map<string, string>();
  private readonly absent = new Set<string>();
  private totalBytes = 0;

  constructor(
    readonly root: string,
    readonly kind: Kind,
    readonly id: string,
    private readonly git: Git | undefined,
    limits: Limits = defaults,
    readonly requestedRef?: string,
    private readonly unavailable: readonly string[] = [],
  ) {
    this.limits = limits;
    this.entries = this.inventory();
    this.files = [...this.entries.keys()].sort(order);
    this.enforceInventory();
    for (const path of this.files) {
      const parts = path.split("/");
      for (let index = 1; index < parts.length; index++) {
        this.directoryNames.add(parts.slice(0, index).join("/"));
      }
    }
  }

  get meta() {
    return {
      kind: this.kind,
      id: this.id,
      ...(this.requestedRef !== undefined
        ? { requestedRef: this.requestedRef }
        : {}),
    };
  }

  isRegular(path: string) {
    const entry = this.entries.get(path);
    return entry !== undefined && regular(entry);
  }

  private inventory() {
    if (this.kind !== "directory")
      return this.git!.inventory(this.kind, this.id, this.limits);
    const entries = directoryInventory(this.root, this.limits);
    for (const path of this.unavailable) {
      if (!safePath(path) || protectedPath(path) || entries.has(path))
        throw new Error("Ambiguous archive entry.");
      entries.set(path, { mode: "unknown" });
    }
    return entries;
  }

  private limits: Limits;
  setLimits(limits: Limits) {
    this.limits = limits;
    this.enforceInventory();
    if (this.totalBytes > limits.maxTotalBytes)
      throw new Error("Snapshot byte limit exceeded.");
  }

  private enforceInventory() {
    if (
      this.files.length > this.limits.maxFiles ||
      this.files.some((path) => path.split("/").length > 64)
    ) {
      throw new Error("Snapshot inventory limit exceeded.");
    }
  }

  // realpath can echo the caller's spelling on a case-insensitive volume.
  // Consult directory entries only when the disk and the inventory disagree.
  private diskSpelling(parts: string[]) {
    let parent = "";
    for (const part of parts) {
      let names = this.spellings.get(parent);
      if (!names) {
        names = new Map();
        for (const name of readdirSync(join(this.root, parent))) {
          const key = name.toLowerCase();
          names.set(key, names.has(key) ? undefined : name);
        }
        this.spellings.set(parent, names);
      }
      const name = names.get(part.toLowerCase());
      if (!name) return;
      parent = parent ? parent + "/" + name : name;
      if (!this.directoryNames.has(parent) && !this.entries.has(parent)) return;
    }
    return parent;
  }

  lookup(path: string): "present" | "absent" | "unknown" {
    if (path === ".") return "present";
    if (!safePath(path) || protectedPath(path) || generatedPath(path))
      return "unknown";
    if (this.absent.has(path)) return "absent";
    const parts = path.split("/");
    for (let index = 1; index < parts.length; index++) {
      const ancestor = this.entries.get(parts.slice(0, index).join("/"));
      if (ancestor && !regular(ancestor) && ancestor.mode !== "directory")
        return "unknown";
    }
    const entry = this.entries.get(path);
    if (entry && !regular(entry) && entry.mode !== "directory")
      return "unknown";
    if (entry || this.directoryNames.has(path)) return "present";
    if (this.kind === "worktree" || this.kind === "directory") {
      const info = physical(this.root, path);
      if (info) {
        if (info.isSymbolicLink()) return "unknown";
        const canonical = this.diskSpelling(parts);
        if (canonical && canonical !== path) return "absent";
        return "unknown";
      }
      if (this.kind === "worktree" && this.git!.ignored(path)) return "unknown";
      this.absent.add(path);
    }
    return "absent";
  }

  preload(paths: readonly string[]) {
    const pending = new Set<string>();
    for (const path of paths) {
      const entry = this.entries.get(path);
      if (!entry?.oid || !regular(entry) || this.blobs.has(entry.oid)) continue;
      pending.add(entry.oid);
    }
    const oids = [...pending];
    for (let start = 0; start < oids.length; start += 256) {
      const group = oids.slice(start, start + 256);
      const output = decode(
        this.git!.read(
          ["cat-file", "--batch-check"],
          Buffer.from(group.join("\n") + "\n"),
        ),
      )
        .replace(/\n$/, "")
        .split("\n");
      let batch: string[] = [];
      let batchSize = 0;
      for (const [index, header] of output.entries()) {
        const match = /^([a-f0-9]+) blob (\d+)$/.exec(header);
        if (
          !match?.[1] ||
          match[1] !== group[index] ||
          output.length !== group.length
        ) {
          throw new Error("Required Git blob is unavailable.");
        }
        const size = Number(match[2]);
        if (size > this.limits.maxFileBytes) {
          this.blobs.set(match[1], undefined);
          continue;
        }
        if (batchSize + size > 8 * 1024 * 1024) {
          this.readBlobs(batch);
          batch = [];
          batchSize = 0;
        }
        batch.push(match[1]);
        batchSize += size;
      }
      if (batch.length) this.readBlobs(batch);
    }
  }

  private readBlobs(oids: string[]) {
    const output = this.git!.read(
      ["cat-file", "--batch"],
      Buffer.from(oids.join("\n") + "\n"),
      10 * 1024 * 1024,
    );
    let cursor = 0;
    for (const oid of oids) {
      const newline = output.indexOf(10, cursor);
      const header = /^([a-f0-9]+) blob (\d+)$/.exec(
        output.toString("ascii", cursor, newline),
      );
      const bytes = Number(header?.[2]);
      const end = newline + 1 + bytes;
      if (
        newline < 0 ||
        header?.[1] !== oid ||
        bytes > this.limits.maxFileBytes ||
        output[end] !== 10
      ) {
        throw new Error("Git blob stream did not match its inventory.");
      }
      this.blobs.set(oid, this.consume(output.subarray(newline + 1, end)));
      cursor = end + 1;
    }
    if (cursor !== output.length)
      throw new Error("Git blob stream has trailing data.");
  }

  private consume(buffer: Buffer) {
    this.totalBytes += buffer.length;
    if (this.totalBytes > this.limits.maxTotalBytes)
      throw new Error("Snapshot byte limit exceeded.");
    if (buffer.includes(0)) return undefined;
    try {
      return decode(buffer);
    } catch {
      return undefined;
    }
  }

  read(path: string) {
    const entry = this.entries.get(path);
    if (!entry || !regular(entry)) return undefined;
    if (entry.oid) {
      this.preload([path]);
      const text = this.blobs.get(entry.oid);
      return text !== undefined &&
        Buffer.byteLength(text) <= this.limits.maxFileBytes
        ? text
        : undefined;
    }
    if (!this.texts.has(path)) {
      const bytes = this.worktreeBytes(path);
      this.texts.set(path, bytes ? this.consume(bytes) : undefined);
    }
    return this.texts.get(path);
  }

  private hashBytes = 0;
  blobId(path: string, algorithm: "sha1" | "sha256") {
    if (!this.isRegular(path) || generatedPath(path)) return;
    const entry = this.entries.get(path)!;
    if (entry.oid) return entry.oid;
    if (this.hashBytes >= Math.min(this.limits.maxTotalBytes, 32 * 1024 * 1024))
      return;
    const buffer = this.worktreeBytes(path);
    if (!buffer) return;
    this.hashBytes += buffer.length;
    // Compare with Git blob IDs without feeding files through Git filters.
    return createHash(algorithm)
      .update("blob " + buffer.length + "\0")
      .update(buffer)
      .digest("hex");
  }

  private worktreeBytes(path: string) {
    const filename = join(this.root, path);
    const info = physical(this.root, path);
    if (!info?.isFile())
      throw new Error("Snapshot file changed before reading.");
    const actual = relative(this.root, realpathSync(filename));
    if (
      isAbsolute(actual) ||
      actual === ".." ||
      actual.startsWith(".." + sep) ||
      actual.split(sep).join("/") !== path
    )
      throw new Error("Snapshot file escaped its inventory path.");
    const fd = openSync(
      filename,
      constants.O_RDONLY |
        (constants.O_NOFOLLOW ?? 0) |
        (constants.O_NONBLOCK ?? 0),
    );
    try {
      if (
        process.platform === "linux" &&
        realpathSync("/proc/self/fd/" + fd) !== filename
      ) {
        throw new Error("Opened snapshot file escaped its inventory path.");
      }
      const before = fstatSync(fd);
      const signature = fileSignature(before);
      if (!before.isFile() || fileSignature(info) !== signature)
        throw new Error("Snapshot file changed before reading.");
      if (this.reads.has(path) && this.reads.get(path) !== signature)
        throw new Error("Snapshot file changed between reads.");
      this.reads.set(path, signature);
      if (before.size > this.limits.maxFileBytes) return undefined;
      const buffer = Buffer.alloc(before.size);
      let offset = 0;
      while (offset < buffer.length) {
        const length = readSync(
          fd,
          buffer,
          offset,
          buffer.length - offset,
          offset,
        );
        if (!length) throw new Error("Snapshot file shrank during reading.");
        offset += length;
      }
      if (fileSignature(fstatSync(fd)) !== signature)
        throw new Error("Snapshot file changed during reading.");
      return buffer;
    } finally {
      closeSync(fd);
    }
  }

  verify() {
    if (this.kind === "commit") return;
    if (signatures(this.inventory()) !== signatures(this.entries))
      throw new Error("Snapshot inventory changed during analysis.");
    for (const [path, before] of this.reads) {
      const after = physical(this.root, path);
      if (!after?.isFile() || fileSignature(after) !== before)
        throw new Error("Snapshot content changed during analysis.");
    }
    for (const path of this.absent) {
      if (physical(this.root, path))
        throw new Error("A missing snapshot path appeared during analysis.");
    }
  }

  versions() {
    const entries = new Map<string, string>();
    for (const [path, entry] of this.entries) {
      if (!regular(entry) || entry.oid) {
        entries.set(path, entry.mode + ":" + (entry.oid ?? ""));
        continue;
      }
      const info = physical(this.root, path);
      if (!info?.isFile()) throw new Error("Snapshot changed during watch.");
      const signature = fileSignature(info);
      if (this.reads.has(path) && this.reads.get(path) !== signature)
        throw new Error("Snapshot changed during watch.");
      this.reads.set(path, signature);
      entries.set(path, "regular:" + signature);
    }
    return entries;
  }

  contentId() {
    if (this.kind === "commit") return this.id;
    return (
      this.kind +
      ":" +
      createHash("sha256")
        .update(signatures(this.entries))
        .update(JSON.stringify([...this.reads]))
        .digest("hex")
    );
  }
}

export function findRoot(input: string) {
  const root = realpathSync(resolve(input));
  if (!statSync(root).isDirectory())
    throw new Error("Analysis root must be a directory.");
  for (let folder = root; ; folder = dirname(folder)) {
    try {
      const marker = lstatSync(join(folder, ".git"));
      if (
        marker.isSymbolicLink() ||
        (!marker.isFile() && !marker.isDirectory())
      )
        throw new Error("Unsupported Git metadata marker.");
      if (marker.isDirectory()) lstatSync(join(folder, ".git", "HEAD"));
      const git = new Git(folder);
      if (
        decode(git.read(["rev-parse", "--is-inside-work-tree"])).trim() !==
        "true"
      )
        throw new Error("Invalid Git working tree.");
      for (const name of [
        "objects/info/alternates",
        "objects/info/http-alternates",
      ]) {
        const path = decode(
          git.read(["rev-parse", "--path-format=absolute", "--git-path", name]),
        ).replace(/\r?\n$/, "");
        try {
          const entry = lstatSync(path);
          if (!entry.isFile() || entry.size > 0)
            throw new Error("External Git object alternates are unsupported.");
        } catch (error) {
          if (!missing(error)) throw error;
        }
      }
      return { root: folder, git };
    } catch (error) {
      if (!missing(error)) throw error;
    }
    if (dirname(folder) === folder) return { root, git: undefined };
  }
}
