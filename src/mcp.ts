#!/usr/bin/env node
import { createInterface } from "node:readline";
import { z } from "zod";
import { isolated } from "./isolated.js";
import { ruleIds, ruleInfo } from "./policy.js";
import { sanitizeReport, version } from "./report.js";

const empty = z.strictObject({});
const check = z.strictObject({
  staged: z.boolean().optional().describe("Compare the Git index with HEAD."),
  base: z
    .string()
    .min(1)
    .max(1024)
    .optional()
    .describe("Compare HEAD with the merge base of this local ref."),
});
const tools = [
  {
    name: "stale_scan",
    description: "Scan documentation in the current workspace.",
    schema: empty,
  },
  {
    name: "stale_check",
    description: "Check new drift since HEAD. Use staged or base, never both.",
    schema: check,
  },
  {
    name: "stale_rules",
    description: "List available documentation checks and fixes.",
    schema: empty,
  },
];
const request = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number().int()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});
const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
function send(id: string | number | null, body: object) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...body }) + "\n");
}
async function handle(line: string) {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return send(null, { error: { code: -32700, message: "Parse error" } });
  }
  const parsed = request.safeParse(raw);
  if (!parsed.success)
    return send(null, { error: { code: -32600, message: "Invalid request" } });
  const { method, id, params } = parsed.data;
  if (id === undefined) return;
  const reply = (result: object) => send(id, { result });
  const error = (code: number, message: string) =>
    send(id, { error: { code, message } });
  if (method === "initialize")
    return reply({
      protocolVersion:
        versions.find((v) => v === params?.protocolVersion) ?? versions[0],
      capabilities: { tools: {} },
      serverInfo: { name: "stale-mcp", version },
    });
  if (method === "ping") return reply({});
  if (method === "tools/list")
    return reply({
      tools: tools.map(({ name, description, schema }) => ({
        name,
        description,
        inputSchema: z.toJSONSchema(schema),
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      })),
    });
  if (method !== "tools/call") return error(-32601, "Method not found");
  const tool = tools.find((item) => item.name === params?.name);
  if (!tool) return error(-32602, "Unknown tool");
  const args = params?.arguments === undefined ? {} : params.arguments;
  if (!tool.schema.safeParse(args).success)
    return error(-32602, "Invalid tool arguments");
  const { base, staged } = check.parse(args);
  if (staged && base) return error(-32602, "Use either staged or base");
  try {
    const data =
      tool.name === "stale_rules"
        ? { rules: ruleInfo }
        : sanitizeReport(
            await isolated({
              mode: tool.name === "stale_check" ? "check" : "scan",
              root: process.cwd(),
              rules: ruleIds,
              failOn: "confirmed",
              verbose: false,
              ...(base ? { base } : {}),
              ...(staged ? { staged } : {}),
            }),
          );
    return reply({
      structuredContent: data,
      content: [{ type: "text", text: JSON.stringify(data) }],
      isError: "exitCode" in data && data.exitCode === 2,
    });
  } catch {
    return error(-32603, "Analysis could not start");
  }
}
for await (const line of createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
}))
  await handle(line);
