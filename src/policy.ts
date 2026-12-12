import { posix } from "node:path";
import { parse, printParseErrorCode, type ParseError } from "jsonc-parser";
import { z } from "zod";
import picomatch from "picomatch";
import {
  defaults,
  protectedPath,
  safePath,
  type Snapshot,
} from "./snapshot.js";

export const ruleInfo = {
  "file.link-missing": {
    description: "Local Markdown target is missing.",
    fix: "Update the link or restore its target.",
  },
  "nav.page-missing": {
    description: "A navigation page is missing.",
    fix: "Update the navigation entry or restore the page.",
  },
  "heading.missing": {
    description: "A local heading anchor is missing.",
    fix: "Update the fragment or restore the heading.",
  },
  "file.path-removed": {
    description: "A documented repository path was removed.",
    fix: "Update the path or restore the file.",
  },
  "cli.flag-missing": {
    description: "A documented CLI flag was removed.",
    fix: "Update the example or restore the flag.",
  },
  "script.missing": {
    description: "A literal package command names an undeclared script.",
    fix: "Update the command or restore the package script.",
  },
  "api.export-removed": {
    description: "A static import names an absent local public export.",
    fix: "Update the example or restore the public API.",
  },
} as const;
export type RuleId = keyof typeof ruleInfo;
export const ruleIds = Object.keys(ruleInfo) as RuleId[];
const severity = z.enum(["error", "warning", "off"]);
const pattern = z
  .string()
  .min(1)
  .max(256)
  .refine(
    (value) =>
      !/^[!/]|[\\\u0000-\u001f:{}()]/.test(value) &&
      !value.split("/").includes(".."),
  );
const repoPath = z
  .string()
  .max(1024)
  .refine((path) => safePath(path) && !protectedPath(path));
const schemas = z
  .strictObject({
    schemaVersion: z.literal(1),
    docs: z
      .strictObject({
        include: z.array(pattern).min(1).max(100).optional(),
        ignore: z.array(pattern).max(100).optional(),
        exclude: z.array(pattern).max(100).optional(),
        inline: z.boolean().optional(),
      })
      .optional(),
    rules: z
      .strictObject({
        "file.link-missing": severity.optional(),
        "nav.page-missing": severity.optional(),
        "heading.missing": severity.optional(),
        "file.path-removed": severity.optional(),
        "cli.flag-missing": severity.optional(),
        "script.missing": severity.optional(),
        "api.export-removed": severity.optional(),
      })
      .optional(),
    entrypoints: z
      .array(
        z.strictObject({
          package: z
            .string()
            .regex(/^(?:@[\w.-]+\/)?[\w.-]+$/)
            .max(214),
          subpath: z
            .string()
            .refine(
              (value) =>
                value === "." ||
                (value.startsWith("./") && safePath(value.slice(2))),
            ),
          mode: z.literal("import"),
          source: repoPath,
        }),
      )
      .max(100)
      .optional(),
    siteRoutes: z
      .array(
        z.strictObject({
          docs: pattern,
          route: repoPath.refine(
            (path) => !posix.extname(path) && !/[?#%]/.test(path),
          ),
          source: repoPath,
        }),
      )
      .max(100)
      .optional(),
    workspaceScopes: z
      .array(
        z.strictObject({
          docs: pattern,
          workspace: z.union([z.literal("."), repoPath]),
        }),
      )
      .max(100)
      .optional(),
    limits: z
      .strictObject({
        maxFileBytes: z
          .number()
          .int()
          .min(1)
          .max(defaults.maxFileBytes)
          .optional(),
        maxTotalBytes: z
          .number()
          .int()
          .min(1)
          .max(defaults.maxTotalBytes)
          .optional(),
        maxFiles: z.number().int().min(1).max(defaults.maxFiles).optional(),
        timeoutSeconds: z
          .number()
          .positive()
          .min(0.05)
          .max(defaults.timeoutSeconds)
          .optional(),
      })
      .optional(),
  })
  .superRefine((config, ctx) => {
    const keys = (config.entrypoints ?? []).map(
      (mapping) => mapping.package + ":" + mapping.subpath,
    );
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({
        code: "custom",
        path: ["entrypoints"],
        message: "Duplicate mapping",
      });
    const routes = (config.siteRoutes ?? []).map(({ docs, route }) =>
      JSON.stringify([docs, route]),
    );
    if (new Set(routes).size !== routes.length)
      ctx.addIssue({
        code: "custom",
        path: ["siteRoutes"],
        message: "Duplicate site route mapping",
      });
    const limits = config.limits;
    if (
      (limits?.maxFileBytes ?? defaults.maxFileBytes) >
      (limits?.maxTotalBytes ?? defaults.maxTotalBytes)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["limits"],
        message: "maxFileBytes must not exceed maxTotalBytes",
      });
    }
  });

export const defaultConfig = ".stale.jsonc";
export function readPolicy(snapshot: Snapshot, path: string, required = false) {
  const raw = snapshot.read(path);
  if (raw === undefined && (required || snapshot.lookup(path) !== "absent")) {
    throw new Error("Policy must be a readable, in-boundary UTF-8 JSONC file.");
  }
  return raw;
}

export function parsePolicy(raw: string | undefined, origin: string) {
  const errors: ParseError[] = [];
  const value: unknown =
    raw === undefined
      ? { schemaVersion: 1 }
      : parse(raw.replace(/^\uFEFF/, ""), errors, { allowTrailingComma: true });
  if (errors[0])
    throw new Error(
      "Invalid policy JSONC: " + printParseErrorCode(errors[0].error) + ".",
    );
  const checked = schemas.safeParse(value);
  if (!checked.success) {
    throw new Error(
      "Invalid policy at " +
        (checked.error.issues[0]?.path.join(".") || "root") +
        ". See docs/configuration.md for supported fields and limits.",
    );
  }
  const config = checked.data;
  const match = (patterns: string[]) =>
    patterns.length
      ? picomatch(patterns, {
          dot: true,
          nonegate: true,
          noext: true,
          nobrace: true,
        })
      : () => false;
  const include = config.docs?.include
    ? match(config.docs.include)
    : () => true;
  const exclude = match([
    ...(config.docs?.exclude ?? []),
    ...(config.docs?.ignore ?? []),
  ]);
  return {
    origin,
    docs: (path: string) =>
      /(?:^|\/)(?:AGENTS|CLAUDE)\.md$/.test(path) ||
      path === ".github/copilot-instructions.md" ||
      ((/\.mdx?$/i.test(path) ||
        /^(?:docs|mint|_?meta)\.json$/.test(posix.basename(path))) &&
        include(path) &&
        !exclude(path)),
    inline: config.docs?.inline ?? true,
    rules: config.rules ?? {},
    entrypoints: config.entrypoints ?? [],
    siteRoutes: (config.siteRoutes ?? []).map(({ docs, route, source }) => ({
      matches: match([docs]),
      route,
      source,
    })),
    workspaceScopes: (config.workspaceScopes ?? []).map((scope) => ({
      matches: match([scope.docs]),
      workspace: scope.workspace,
    })),
    limits: {
      maxFileBytes: config.limits?.maxFileBytes ?? defaults.maxFileBytes,
      maxTotalBytes: config.limits?.maxTotalBytes ?? defaults.maxTotalBytes,
      maxFiles: config.limits?.maxFiles ?? defaults.maxFiles,
      timeoutSeconds: config.limits?.timeoutSeconds ?? defaults.timeoutSeconds,
    },
  };
}
export type Policy = ReturnType<typeof parsePolicy>;
