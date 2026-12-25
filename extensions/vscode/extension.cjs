const { fork } = require("node:child_process");
const { join } = require("node:path");
const vscode = require("vscode");
const { workspace, window, languages, commands } = vscode;

function activate(context) {
  const diagnostics = languages.createDiagnosticCollection("stale");
  const sessions = new Map();
  const fixes = new Map();
  const docs = (uri) => /\.mdx?$/i.test(uri.path);
  const folders = () =>
    (workspace.workspaceFolders || []).filter((f) => f.uri.scheme === "file");
  const dirty = (uri) =>
    workspace.textDocuments.some(
      (d) => d.isDirty && d.uri.toString() === uri.toString(),
    );

  function clear(uri) {
    diagnostics.delete(uri);
    fixes.delete(uri.toString());
  }
  function dispose(session) {
    clearTimeout(session.timer);
    session.cancel?.();
    session.files.forEach(clear);
    sessions.delete(session.folder);
  }

  function publish(session, result, manual) {
    session.files.forEach(clear);
    session.files = [];
    if (result.error) {
      if (manual) void window.showWarningMessage("Stale · " + result.error);
      return;
    }
    let count = 0;
    for (const file of result.files) {
      const uri = vscode.Uri.joinPath(session.folder.uri, file.path);
      if (dirty(uri) || workspace.getWorkspaceFolder(uri) !== session.folder)
        continue;
      const issues = file.diagnostics.map((item) => {
        const range = new vscode.Range(...item.start, ...item.end);
        const diagnostic = new vscode.Diagnostic(
          range,
          item.message,
          item.error
            ? vscode.DiagnosticSeverity.Error
            : vscode.DiagnosticSeverity.Warning,
        );
        diagnostic.source = "Stale";
        diagnostic.code = item.ruleId;
        return diagnostic;
      });
      diagnostics.set(uri, issues);
      session.files.push(uri);
      fixes.set(uri.toString(), file.fixes);
      count += issues.length;
    }
    if (manual) {
      const text =
        count +
        (count === 1 ? " finding" : " findings") +
        " in " +
        result.documents +
        (result.documents === 1 ? " saved document" : " saved documents") +
        (result.unchecked ? " · " + result.unchecked + " unchecked" : "");
      window.setStatusBarMessage("Stale · " + text, 6500);
    }
  }

  function scan(folder, mode = "scan", manual = false) {
    if (!workspace.isTrusted || folder.uri.scheme !== "file") return;
    const session = sessions.get(folder) ?? { folder, files: [] };
    sessions.set(folder, session);
    clearTimeout(session.timer);
    session.cancel?.();
    return new Promise((resolve) => {
      const started = Date.now();
      const child = fork(join(context.extensionPath, "engine.cjs"), [], {
        cwd: context.extensionPath,
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        execArgv: ["--max-old-space-size=768"],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", NODE_OPTIONS: "" },
      });
      let done = false;
      let timer;
      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        session.cancel = undefined;
        if (!result || result.error) child.kill();
        if (result) publish(session, result, manual);
        resolve();
      };
      const deadline = (seconds) => {
        clearTimeout(timer);
        timer = setTimeout(
          () => finish({ error: "Scan timed out." }),
          Math.max(0, started + 1000 * Math.min(120, seconds) - Date.now()),
        );
      };
      session.cancel = () => finish();
      child.on("error", () =>
        finish({ error: "Could not start the scanner." }),
      );
      child.once("exit", () =>
        finish({ error: "The scanner stopped before finishing." }),
      );
      child.on("message", ({ seconds, result }) => {
        if (done) return;
        if (seconds) deadline(seconds);
        if (result) finish(result);
      });
      deadline(120);
      child.send({ root: folder.uri.fsPath, mode });
    });
  }

  function schedule(uri, opened = false) {
    if (uri.scheme !== "file" || (opened && !docs(uri))) return;
    const folder = workspace.getWorkspaceFolder(uri);
    if (!folder || !workspace.getConfiguration("stale", uri).get("scanOnSave"))
      return;
    const session = sessions.get(folder) ?? { folder, files: [] };
    sessions.set(folder, session);
    clearTimeout(session.timer);
    session.timer = setTimeout(() => scan(folder), 500);
  }

  async function manual(mode) {
    const available = folders();
    if (!workspace.isTrusted || !available.length) {
      void window.showWarningMessage("Stale needs a trusted local workspace.");
      return;
    }
    const folder =
      workspace.getWorkspaceFolder(
        window.activeTextEditor?.document.uri ?? available[0].uri,
      ) ??
      (available.length === 1
        ? available[0]
        : await window.showWorkspaceFolderPick());
    if (folder)
      await window.withProgress(
        {
          location: vscode.ProgressLocation.Window,
          title: "Checking documentation",
        },
        () => scan(folder, mode, true),
      );
  }

  const quick = vscode.CodeActionKind.QuickFix;
  context.subscriptions.push(
    {
      dispose() {
        for (const session of sessions.values()) dispose(session);
      },
    },
    diagnostics,
    commands.registerCommand("stale.scan", () => manual("scan")),
    commands.registerCommand("stale.check", () => manual("check")),
    workspace.onDidChangeWorkspaceFolders(({ removed }) => {
      for (const folder of removed)
        if (sessions.has(folder)) dispose(sessions.get(folder));
    }),
    workspace.onDidOpenTextDocument((doc) => schedule(doc.uri, true)),
    workspace.onDidSaveTextDocument((doc) => schedule(doc.uri)),
    workspace.onDidChangeTextDocument(({ document }) => {
      if (document.isDirty && docs(document.uri)) clear(document.uri);
    }),
    workspace.onDidDeleteFiles(({ files }) => {
      for (const uri of files) {
        clear(uri);
        schedule(uri);
      }
    }),
    workspace.onDidRenameFiles(({ files }) => {
      for (const { oldUri, newUri } of files) {
        clear(oldUri);
        schedule(oldUri);
        schedule(newUri);
      }
    }),
    workspace.onDidCreateFiles(({ files }) =>
      files.forEach((uri) => schedule(uri)),
    ),
    languages.registerCodeActionsProvider(
      { scheme: "file", pattern: "**/*.{md,mdx,MD,MDX}" },
      {
        provideCodeActions(document, range) {
          if (document.isDirty || !workspace.isTrusted) return [];
          const actions = [];
          for (const { line, before, after } of fixes.get(
            document.uri.toString(),
          ) ?? []) {
            if (
              line < range.start.line ||
              line > range.end.line ||
              line >= document.lineCount
            )
              continue;
            const current = document.lineAt(line);
            if (current.text !== before) continue;
            const action = new vscode.CodeAction(
              "Stale: Fix link paths on this line",
              quick,
            );
            action.edit = new vscode.WorkspaceEdit();
            action.edit.replace(document.uri, current.range, after);
            actions.push(action);
          }
          return actions;
        },
      },
      { providedCodeActionKinds: [quick] },
    ),
  );
  for (const doc of workspace.textDocuments) schedule(doc.uri, true);
}

module.exports = { activate };
