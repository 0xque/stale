import { emitKeypressEvents, type Key } from "node:readline";
import { styleText } from "node:util";
import type { Evidence, Finding } from "./engine.js";
import { overview, type Paint, sanitizeReport, type Report } from "./report.js";

type Tone = Parameters<Paint>[0];
const screenOn = "\x1b[?1049h\x1b[?25l";
const screenOff = "\x1b[?25h\x1b[?1049l";
const segmenter = new Intl.Segmenter();
const cells = (text: string) =>
  Array.from(segmenter.segment(text), ({ segment }) => ({
    text: segment,
    width: /^[\x20-\x7e]$/.test(segment) ? 1 : 2,
  }));

function fit(text: string, width: number, pad = false) {
  let used = 0;
  let line = "";
  for (const cell of cells(text)) {
    if (used + cell.width > width) {
      if (used < width) {
        line += "~";
        used++;
      }
      break;
    }
    line += cell.text;
    used += cell.width;
  }
  return line + (pad ? " ".repeat(width - used) : "");
}

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  let used = 0;
  for (const word of text.split(/\s+/u)) {
    const units = cells(word);
    const length = units.reduce((sum, cell) => sum + cell.width, 0);
    if (used && used + 1 + length > width) {
      lines.push(line);
      line = "";
      used = 0;
    }
    if (used) {
      line += " ";
      used++;
    }
    for (const cell of units) {
      if (used + cell.width > width) {
        lines.push(line);
        line = "";
        used = 0;
      }
      line += cell.text;
      used += cell.width;
    }
  }
  return used ? [...lines, line] : lines;
}

const clamp = (value: number, max: number) =>
  Math.min(Math.max(0, value), Math.max(0, max));
const location = (finding: Finding) => {
  const { path, startLine, startColumn } = finding.claim.span;
  return path + ":" + startLine + ":" + startColumn;
};
const status = (finding: Finding) =>
  finding.classification === "unchecked" ? "unchecked" : finding.severity;

function evidence(finding: Finding, width: number, paint: Paint) {
  const lines: string[] = [];
  const add = (text: string, tone?: Tone) => {
    lines.push(
      ...wrap(text, width).map((line) => (tone ? paint(tone, line) : line)),
    );
  };
  const items = (label: string, entries: readonly Evidence[]) => {
    if (!entries.length) return;
    lines.push("");
    add(label, "dim");
    for (const entry of entries) {
      if (entry.path)
        add(entry.path + (entry.line ? ":" + entry.line : ""), "bold");
      add(entry.detail);
    }
  };
  add(
    status(finding).toUpperCase() + "  /  " + finding.lifecycle,
    status(finding) === "error" ? "magenta" : "bold",
  );
  add(finding.message, "bold");
  lines.push("");
  add("Source", "dim");
  add(location(finding));
  add(finding.ruleId, "dim");
  items("Before", finding.before ?? []);
  items("After", finding.after);
  if (finding.fix) {
    lines.push("");
    add("Fix", "dim");
    add(finding.fix);
  }
  return lines;
}

function list(
  findings: Finding[],
  selected: number,
  capacity: number,
  width: number,
  paint: Paint,
  wide: boolean,
) {
  const start = clamp(
    selected - Math.floor(capacity / 2),
    findings.length - capacity,
  );
  return findings.slice(start, start + capacity).flatMap((finding, index) => {
    const active = start + index === selected;
    const path = fit((active ? "> " : "  ") + location(finding), width, wide);
    const title = active ? paint("cyan", path) : path;
    if (!wide) return [title];
    return [
      title,
      paint(
        "dim",
        fit("  " + status(finding) + " / " + finding.ruleId, width, true),
      ),
      " ".repeat(width),
    ];
  });
}

function frame(
  report: Report,
  findings: Finding[],
  selection: { index: number; scroll: number },
  width: number,
  rows: number,
  paint: Paint,
  showUnchecked: boolean,
) {
  if (width < 26 || rows < 13) {
    return {
      lines: wrap("Resize the terminal or press q.", Math.max(width, 2)).slice(
        0,
        rows,
      ),
      page: 1,
      maxScroll: 0,
    };
  }

  const header = overview(report, width, paint);
  if (report.policy.ignoredHeadChanges)
    header.push(paint("dim", fit("Head policy changes ignored.", width)));
  const key = (name: string, action: string) =>
    paint("cyan", name) + " " + paint("dim", action);
  const footer = [
    [
      findings.length && key("↑↓", width < 45 ? "move" : "select"),
      findings.length && width >= 72 && key("PgUp/Dn", "scroll"),
      report.coverage.unchecked &&
        key(
          "u",
          width < 45 ? "all" : showUnchecked ? "hide unchecked" : "unchecked",
        ),
      findings.length && width >= 72 && key("r", "reset"),
      key("q", "quit"),
    ]
      .filter(Boolean)
      .join("   "),
  ];
  const bodyHeight = Math.max(2, rows - header.length - footer.length - 1);
  const finding = findings[selection.index];
  const body: string[] = [];
  let page = 1;
  let maxScroll = 0;
  if (finding) {
    const wide = width >= 78;
    const left = wide ? Math.min(38, Math.floor(width * 0.38)) : width;
    const listHeight = wide
      ? bodyHeight - 1
      : Math.min(findings.length, bodyHeight >= 12 ? 3 : 1);
    const selectedList = list(
      findings,
      selection.index,
      wide ? Math.max(1, Math.floor(listHeight / 3)) : listHeight,
      left,
      paint,
      wide,
    );
    const detailWidth = wide ? width - left - 3 : width;
    page = Math.max(1, wide ? bodyHeight - 1 : bodyHeight - listHeight - 2);
    const detail = evidence(finding, detailWidth, paint);
    maxScroll = Math.max(0, detail.length - page);
    const offset = clamp(selection.scroll, maxScroll);
    const pageLines = detail.slice(offset, offset + page);
    const progress = selection.index + 1 + " / " + findings.length;
    const evidenceTitle =
      paint("bold", "Evidence") +
      paint(
        "dim",
        offset > 0 || maxScroll
          ? "  " +
              (offset + 1) +
              "-" +
              (offset + pageLines.length) +
              " of " +
              detail.length
          : "",
      );
    if (wide) {
      const divider = paint("dim", " │ ");
      body.push(
        paint("bold", fit("Findings  " + progress, left, true)) +
          divider +
          evidenceTitle,
      );
      for (let i = 0; i < page; i++)
        body.push(
          (selectedList[i] ?? " ".repeat(left)) +
            divider +
            (pageLines[i] ?? ""),
        );
    } else {
      body.push(
        paint("bold", "Findings  " + progress),
        ...selectedList,
        evidenceTitle,
        ...pageLines,
      );
    }
  } else {
    if (!report.coverage.claims)
      body.push(...wrap("No supported claims were found.", width));
    if (report.coverage.unchecked)
      body.push(...wrap("Press u to inspect unchecked claims.", width));
    if (report.summary.existing)
      body.push(
        ...wrap("Use --include-existing to see existing findings.", width),
      );
    if (report.coverage.claims && width >= 52) {
      const rules = Object.entries(report.coverage.rules).filter(
        ([, rule]) => rule.claims,
      );
      const barWidth = Math.min(36, width - 43);
      body.push(
        "",
        paint("bold", "Coverage by rule") +
          " ".repeat(barWidth + 8) +
          paint("dim", "Checked / total"),
      );
      for (const [name, rule] of rules) {
        const checked = rule.claims - rule.unchecked;
        const filled = Math.round((checked * barWidth) / rule.claims);
        body.push(
          name.padEnd(22) +
            paint("cyan", "━".repeat(filled)) +
            paint("dim", "─".repeat(barWidth - filled)) +
            "  " +
            String(checked).padStart(7) +
            paint("dim", " / " + rule.claims),
        );
      }
    }
  }
  while (body.length < bodyHeight) body.push("");
  return {
    lines: [
      ...header,
      ...body.slice(0, bodyHeight),
      paint("dim", "─".repeat(width)),
      ...footer,
    ].slice(0, rows),
    page,
    maxScroll,
  };
}

export async function viewFindings(
  raw: Report,
  verbose: boolean,
  color: boolean,
) {
  const report = sanitizeReport(raw);
  const issues = report.findings.filter(
    (f) => f.classification !== "unchecked",
  );
  const all = [
    ...issues,
    ...report.findings.filter((f) => f.classification === "unchecked"),
  ];
  let showUnchecked = verbose;
  let findings = showUnchecked ? all : issues;
  const input = process.stdin;
  const output = process.stdout;
  const wasRaw = input.isRaw;
  const paint: Paint = color
    ? (tone, text) =>
        styleText(
          tone === "magenta" || tone === "cyan" ? ["bold", tone] : tone,
          text,
          {
            validateStream: false,
          },
        )
    : (_tone, text) => text;
  const selection = { index: 0, scroll: 0 };
  let page = 1;
  let maxScroll = 0;
  let entered = false;
  const restore = () => {
    if (!entered) return;
    entered = false;
    try {
      input.setRawMode(wasRaw);
    } finally {
      try {
        if (!output.destroyed)
          output.write((color ? "\x1b[0m" : "") + screenOff);
      } finally {
        input.pause();
      }
    }
  };
  try {
    return await new Promise<number | undefined>((resolve, reject) => {
      let closing = false;
      let pending: NodeJS.Immediate | undefined;
      const finish = (error?: Error, signalExit?: number) => {
        if (closing) return;
        closing = true;
        if (pending) clearImmediate(pending);
        input
          .off("keypress", keypress)
          .off("end", end)
          .off("close", end)
          .off("error", finish);
        output.off("resize", redraw).off("error", finish);
        process
          .off("SIGINT", interrupt)
          .off("SIGTERM", terminate)
          .off("SIGHUP", hangup);
        if (error) reject(error);
        else resolve(signalExit);
      };
      const end = () => finish();
      const interrupt = () => finish(undefined, 130);
      const terminate = () => finish(undefined, 143);
      const hangup = () => finish(undefined, 129);
      const draw = () => {
        pending = undefined;
        try {
          const view = frame(
            report,
            findings,
            selection,
            Math.max(1, (output.columns || 80) - 1),
            output.rows || 24,
            paint,
            showUnchecked,
          );
          page = view.page;
          maxScroll = view.maxScroll;
          selection.scroll = clamp(selection.scroll, maxScroll);
          output.write(
            "\x1b[H" + view.lines.join("\x1b[K\r\n") + "\x1b[K\x1b[J",
          );
        } catch (error) {
          finish(error as Error);
        }
      };
      const redraw = () => {
        if (!closing && !pending) pending = setImmediate(draw);
      };
      const keypress = (_text: string, key: Key) => {
        if (
          key.name === "q" ||
          key.name === "escape" ||
          (key.ctrl && key.name === "c")
        ) {
          finish();
          return;
        }
        if (key.name === "u") {
          showUnchecked = !showUnchecked;
          findings = showUnchecked ? all : issues;
          selection.index = clamp(selection.index, findings.length - 1);
          selection.scroll = 0;
          redraw();
          return;
        }
        const last = findings.length - 1;
        let next = selection.index;
        switch (key.name) {
          case "up":
          case "k":
            next--;
            break;
          case "down":
          case "j":
            next++;
            break;
          case "home":
          case "r":
            next = 0;
            break;
          case "end":
            next = last;
            break;
          case "pageup":
            selection.scroll = clamp(selection.scroll - page, maxScroll);
            break;
          case "pagedown":
            selection.scroll = clamp(selection.scroll + page, maxScroll);
            break;
          default:
            return;
        }
        next = clamp(next, last);
        if (next !== selection.index || key.name === "r") selection.scroll = 0;
        selection.index = next;
        redraw();
      };
      emitKeypressEvents(input);
      input
        .on("keypress", keypress)
        .once("end", end)
        .once("close", end)
        .once("error", finish);
      output.on("resize", redraw).once("error", finish);
      process
        .once("SIGINT", interrupt)
        .once("SIGTERM", terminate)
        .once("SIGHUP", hangup);
      process.once("exit", restore);
      try {
        input.setRawMode(true);
        entered = true;
        output.write(screenOn);
        input.resume();
        draw();
      } catch (error) {
        finish(error as Error);
      }
    });
  } finally {
    process.off("exit", restore);
    restore();
  }
}
