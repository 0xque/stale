import ts from "typescript";
import { posix } from "node:path";

type Exported = {
  type: boolean;
  value: boolean;
  path: string;
  line: number;
  implementation?: { path: string; line: number };
  signature?: { path: string; line: number; min: number; max?: number };
};

function signature(target: ts.Symbol) {
  // Overloads, JavaScript and tuple rest parameters need full type inference.
  if (target.declarations?.length !== 1) return;
  const declaration = target.declarations[0]!;
  const source = declaration.getSourceFile();
  if (!/\.[cm]?tsx?$/.test(source.fileName)) return;
  const fn = ts.isVariableDeclaration(declaration)
    ? declaration.initializer
    : declaration;
  if (
    !fn ||
    !(
      ts.isFunctionDeclaration(fn) ||
      ts.isArrowFunction(fn) ||
      ts.isFunctionExpression(fn)
    )
  )
    return;
  let min = 0,
    max = 0;
  for (const p of fn.parameters) {
    if (ts.isIdentifier(p.name) && p.name.text === "this") continue;
    if (p.dotDotDotToken) {
      if (!p.type || !ts.isArrayTypeNode(p.type)) return;
      return {
        path: source.fileName.slice(1),
        line: source.getLineAndCharacterOfPosition(fn.getStart()).line + 1,
        min,
      };
    }
    max++;
    if (!p.initializer && !p.questionToken) min = max;
  }
  return {
    path: source.fileName.slice(1),
    line: source.getLineAndCharacterOfPosition(fn.getStart()).line + 1,
    min,
    max,
  };
}

export type ExportGraph =
  | {
      state: "known";
      names: Map<string, Exported>;
      dependencies: string[];
    }
  | { state: "unknown"; reason: string };

const sourcePath = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/i;
export const isSource = (path: string) =>
  sourcePath.test(path) && !/\.cts$|\.cjs$|\.d\.[cm]?ts$/i.test(path);

export function inspectExports(
  entry: string,
  files: ReadonlyMap<string, string>,
): ExportGraph {
  const unknown = (reason: string): ExportGraph => ({
    state: "unknown",
    reason,
  });
  const options: ts.CompilerOptions = {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.Preserve,
    target: ts.ScriptTarget.ESNext,
    allowJs: true,
    noEmit: true,
    noLib: true,
    noResolve: false,
    types: [],
  };
  const virtual = new Map(
    [...files].map(([path, content]) => ["/" + path, content]),
  );
  const directories = new Set(["/"]);
  for (const path of virtual.keys()) {
    for (
      let dir = posix.dirname(path);
      !directories.has(dir);
      dir = posix.dirname(dir)
    ) {
      directories.add(dir);
    }
  }
  const fileExists = (path: string) => isSource(path) && virtual.has(path);
  const readFile = (path: string) =>
    fileExists(path) ? virtual.get(path) : undefined;
  const resolve = (name: string, from: string) => {
    if (!/^\.\.?\//.test(name) || name.includes("\\")) return undefined;
    if (
      posix
        .normalize(posix.join(posix.dirname(from).slice(1), name))
        .startsWith("../")
    )
      return undefined;
    return ts.resolveModuleName(name, from, options, {
      fileExists,
      readFile,
      directoryExists: (path) => directories.has(path),
    }).resolvedModule;
  };
  const host: ts.CompilerHost = {
    fileExists,
    readFile,
    getSourceFile(path, languageVersion) {
      const content = readFile(path);
      return content === undefined
        ? undefined
        : ts.createSourceFile(path, content, languageVersion, true);
    },
    resolveModuleNames: (names, from) =>
      names.map((name) => resolve(name, from)),
    getDefaultLibFileName: () => "/__stale_no_lib__",
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (path) => path,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    writeFile() {
      throw new Error("Analysis attempted to emit files");
    },
  };
  const program = ts.createProgram(["/" + entry], options, host);
  const root = program.getSourceFile("/" + entry);
  if (!root) return unknown("Public source entry is unavailable.");
  const checker = program.getTypeChecker();
  for (const source of program.getSourceFiles()) {
    if (
      program.getSyntacticDiagnostics(source).length ||
      !ts.isExternalModule(source) ||
      source.referencedFiles.length ||
      source.typeReferenceDirectives.length ||
      source.libReferenceDirectives.length ||
      source.impliedNodeFormat === ts.ModuleKind.CommonJS
    ) {
      return unknown("Source graph contains an unsupported or invalid module.");
    }
    let unsupported = false;
    const visit = (node: ts.Node) => {
      if (
        ts.isModuleDeclaration(node) ||
        ts.isImportEqualsDeclaration(node) ||
        (ts.isExportAssignment(node) && node.isExportEquals) ||
        (ts.isIdentifier(node) &&
          (node.text === "module" || node.text === "exports")) ||
        (ts.canHaveModifiers(node) &&
          ts
            .getModifiers(node)
            ?.some(
              (modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword,
            ))
      ) {
        unsupported = true;
      }
      if (ts.isExportDeclaration(node) || ts.isImportDeclaration(node)) {
        if (
          ts.isExportDeclaration(node) &&
          node.isTypeOnly &&
          !node.exportClause
        )
          unsupported = true;
        const specifier = node.moduleSpecifier;
        if (
          specifier &&
          (!ts.isStringLiteral(specifier) ||
            !resolve(specifier.text, source.fileName))
        )
          unsupported = true;
      }
      if (!unsupported) ts.forEachChild(node, visit);
    };
    visit(source);
    if (unsupported)
      return unknown(
        "Source graph contains unresolved imports or unsupported declarations.",
      );
    // Compiler diagnostics about unrelated expression types do not change the export table.
    if (
      program
        .getSemanticDiagnostics(source)
        .some(
          (diagnostic) =>
            [
              1194, 2300, 2303, 2304, 2305, 2306, 2308, 2323, 2451, 2459, 2484,
              2503, 2614, 2724,
            ].includes(diagnostic.code) &&
            (diagnostic.code !== 2304 ||
              source.statements.some(
                (statement) =>
                  (ts.isExportDeclaration(statement) ||
                    ts.isExportAssignment(statement)) &&
                  diagnostic.start !== undefined &&
                  statement.pos <= diagnostic.start &&
                  diagnostic.start < statement.end,
              )),
        )
    ) {
      return unknown("Compiler could not verify an unambiguous export graph.");
    }
  }
  const symbol = checker.getSymbolAtLocation(root);
  if (!symbol) return unknown("Compiler could not resolve the public module.");
  const names = new Map<string, Exported>();
  for (const exported of checker.getExportsOfModule(symbol)) {
    const alias = Boolean(exported.flags & ts.SymbolFlags.Alias);
    const target = alias ? checker.getAliasedSymbol(exported) : exported;
    const declaration = exported.declarations?.[0] ?? target.declarations?.[0];
    if (!declaration || (!target.declarations?.length && alias)) {
      return unknown("Compiler could not resolve an exported alias.");
    }
    const source = declaration.getSourceFile();
    let typeOnly = false;
    const aliases = new Set<ts.Symbol>();
    for (
      let symbol: ts.Symbol | undefined = exported;
      symbol && symbol.flags & ts.SymbolFlags.Alias;
    ) {
      if (aliases.has(symbol))
        return unknown("Compiler found a recursive exported alias.");
      aliases.add(symbol);
      if (
        symbol.declarations?.some((declaration) =>
          ts.isTypeOnlyImportOrExportDeclaration(declaration),
        )
      ) {
        typeOnly = true;
        break;
      }
      const next: ts.Symbol | undefined =
        checker.getImmediateAliasedSymbol(symbol);
      symbol = next;
    }
    const parameters = signature(target);
    const original =
      target.declarations?.length === 1 ? target.declarations[0] : undefined;
    const sourceFile = original?.getSourceFile();
    const implementation =
      original && sourceFile && sourceFile !== source
        ? {
            path: sourceFile.fileName.slice(1),
            line:
              sourceFile.getLineAndCharacterOfPosition(original.getStart())
                .line + 1,
          }
        : undefined;
    names.set(exported.name, {
      ...(parameters ? { signature: parameters } : {}),
      ...(implementation ? { implementation } : {}),
      type: Boolean(
        target.flags & (ts.SymbolFlags.Type | ts.SymbolFlags.Value),
      ),
      value: !typeOnly && Boolean(target.flags & ts.SymbolFlags.Value),
      path: source.fileName.slice(1),
      line:
        source.getLineAndCharacterOfPosition(declaration.getStart()).line + 1,
    });
  }
  return {
    state: "known",
    names,
    dependencies: program
      .getSourceFiles()
      .map((source) => source.fileName.slice(1)),
  };
}
