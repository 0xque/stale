import { literalYaml, object } from "./data.js";
import type { ClaimData, Span } from "./documents.js";
import type { ContractRule } from "./policy.js";

export type Contract = {
  kind: "contract";
  ruleId: ContractRule;
  subject: string;
  scope?: string;
};
export const contract = (
  ruleId: ContractRule,
  subject: string,
  scope?: string,
): Contract => ({
  kind: "contract",
  ruleId,
  subject,
  ...(scope ? { scope } : {}),
});

const packageName = /^(?:@[\w.-]+\/)?[\w-][\w.-]*$/;
const method =
  /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE)\s+(\/[\w./:{}~-]*)(?:\?\S*)?(?:\s+HTTP\/[\d.]+)?$/;
export function operation(text: string) {
  const match = method.exec(text.trim());
  if (match && !match[2]!.startsWith("//"))
    return contract("api.endpoint-removed", match[2]!, match[1]!);
}

export function commandContracts(input: string) {
  const op = operation(input);
  if (op) return [op];
  if (!/^[\w\s@./:=-]+$/.test(input)) return [];
  const parts = input.split(/\s+/);
  const [tool, action, arg] = parts;
  if (
    tool === "make" &&
    parts.length > 1 &&
    parts.slice(1).every((item) => /^[\w][\w.-]*$/.test(item))
  )
    return parts.slice(1).map((name) => contract("make.target-missing", name));
  if (
    tool === "docker-compose" ||
    (tool === "docker" && action === "compose")
  ) {
    const [verb, ...args] = parts.slice(tool === "docker" ? 2 : 1);
    if (!verb || !/^(?:up|start|restart|stop|logs|exec|run|build)$/.test(verb))
      return [];
    const services = args.filter(
      (item) =>
        !["-d", "--detach", "--build", "--rm", "-T", "-f", "--follow"].includes(
          item,
        ),
    );
    if (verb === "exec" || verb === "run") services.splice(1);
    if (services.every((item) => /^[\w][\w.-]*$/.test(item)))
      return services.map((name) => contract("docker.service-missing", name));
  }
  if (tool === "curl") {
    const curl =
      /^curl\s+(?:-X\s*([A-Z]+)\s+)?https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(\/\S*)$/.exec(
        input,
      );
    const result = curl && operation((curl[1] ?? "GET") + " " + curl[2]);
    if (result) return [result];
  }
  if (tool === "pnpm" && action?.startsWith("--filter")) {
    const selector = action === "--filter" ? arg : action.split("=")[1];
    if (selector && packageName.test(selector))
      return [contract("workspace.missing", selector)];
  }
  if (
    tool &&
    /^(?:npm|pnpm|yarn|bun)$/.test(tool) &&
    action &&
    /^(?:i|install|add)$/.test(action)
  ) {
    return parts
      .slice(2)
      .filter((name) => !name.startsWith("-") && packageName.test(name))
      .map((name) => contract("package.install-removed", name));
  }
  return [];
}

// Restrict prose checks to explicit labels and prerequisites. A mention of
// another project's version or an arbitrary localhost URL isn't a requirement.
export function labels(line: string, inLicenseSection: boolean) {
  const out: Contract[] = [];
  const text = line.replace(/[`*]/g, "").trim();
  const flag =
    /(--[\w-]+)\s*(?:\(|,|:)?\s*default(?:s to|:|=)\s*["']?([\w.-]{1,64})(?=[\s)"']|$)/i.exec(
      text,
    );
  if (flag)
    out.push(
      contract("cli.default-changed", flag[1]!, flag[2]!.replace(/\.$/, "")),
    );
  const node =
    /(?:^|\b(?:requires?|needs?|install|prerequisites?:|requirements?:)\s+)node(?:\.js)?\s*(?:version\s*)?(?:(?:>=|≥)\s*v?(\d+(?:\.\d+){0,2})|v?(\d+(?:\.\d+){0,2})(?:\+|\s+or\s+(?:newer|higher|later)))(?=$|[\s,;)]|\.$)/i.exec(
      text,
    );
  if (node) out.push(contract("node.version-mismatch", node[1] ?? node[2]!));
  const license =
    /^(?:license\s*:\s*|licensed under (?:the )?)([a-z0-9.+-]+)(?: license)?\.?$/i.exec(
      text,
    ) ?? (inLicenseSection ? /^([\w.+-]+)(?: license)?\.?$/i.exec(text) : null);
  if (
    license &&
    /^(?:MIT|ISC|Unlicense|Apache-2\.0|BSD-[23]-Clause|MPL-2\.0|(?:A?GPL|LGPL)-[\d.]+(?:-only|-or-later)?)$/.test(
      license[1]!,
    )
  )
    out.push(contract("license.mismatch", license[1]!));
  const port =
    /\b(?:the\s+)?([\w.-]+)\s+service\s+(?:at|on|listens on|runs on|is available at)\s+(?:https?:\/\/)?(?:localhost|127\.0\.0\.1):(\d+)\b/i.exec(
      text,
    );
  if (port) out.push(contract("docker.port-mismatch", port[2]!, port[1]!));
  return out;
}

type Emit = (claim: ClaimData, span?: Span) => void;
type Locate = (start: number, end: number) => Span;
export function actions(value: string, locate: Locate, add: Emit) {
  if (!value.includes("uses:")) return false;
  const yaml = literalYaml(value);
  if (!yaml) return false;
  let found = false;
  function visit(node: unknown, path: (string | number)[], depth: number) {
    if (depth > 20) return;
    if (Array.isArray(node)) {
      node.forEach((item, i) => visit(item, [...path, i], depth + 1));
    } else if (object(node)) {
      if (typeof node.uses === "string" && object(node.with)) {
        for (const key of Object.keys(node.with)) {
          if (!/^[\w-]+$/.test(key)) continue;
          const valueStart = yaml!.offset([...path, "with", key]);
          if (valueStart === undefined) continue;
          const start = value.lastIndexOf(key + ":", valueStart);
          if (start < 0) continue;
          add(
            contract("action.input-removed", key, node.uses),
            locate(start, start + key.length),
          );
          found = true;
        }
      } else {
        for (const [key, child] of Object.entries(node))
          visit(child, [...path, key], depth + 1);
      }
    }
  }
  visit(yaml.value, [], 0);
  return found;
}
