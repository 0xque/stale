import type { Claim } from "./documents.js";
import type { Evaluation } from "./engine.js";
import type { Snapshot } from "./snapshot.js";

type Parsed = { text: string; claims: Claim[]; headings?: Set<string> };
type Evaluated = [string, Evaluation];

// Only the long-lived watch worker owns these objects. Never read a cache
// supplied by the repository or reuse it after a policy change or error.
export class IncrementalScan {
  private documents = new Map<string, Parsed>();
  private results = new WeakMap<Claim, Evaluated>();
  private stamps = new Map<string, string>();
  private context = "";
  private changed = new Set<string>();
  private structure = false;
  private packages = false;
  private configurationChanged = false;
  stats = { documentsReused: 0, claimsReused: 0 };

  prepare(snapshot: Snapshot, context: string) {
    const current = snapshot.versions();
    this.stats = { documentsReused: 0, claimsReused: 0 };
    this.changed = new Set(
      [...this.stamps.keys(), ...current.keys()].filter(
        (path) => this.stamps.get(path) !== current.get(path),
      ),
    );
    const paths = [...this.changed];
    this.structure = paths.some(
      (path) =>
        !this.stamps.has(path) ||
        !current.has(path) ||
        this.stamps.get(path)?.split(":", 1)[0] !==
          current.get(path)?.split(":", 1)[0] ||
        /^(?:.*\/)?\.gitignore$/.test(path),
    );
    this.packages = paths.some((path) =>
      /(^|\/)(?:package\.json|pnpm-workspace\.yaml)$/.test(path),
    );
    this.configurationChanged = paths.some((path) => /\.jsonc?$/i.test(path));
    if (this.context !== context || this.packages) {
      this.clear();
    } else {
      if (this.structure) this.results = new WeakMap();
      for (const path of paths) this.documents.delete(path);
    }
    this.stamps = current;
    this.context = context;
  }

  clear() {
    this.results = new WeakMap();
    this.documents.clear();
    this.stamps.clear();
    this.context = "";
  }

  parse(
    path: string,
    text: string,
    headings: Map<string, Set<string>>,
    parse: () => Claim[],
  ) {
    const last = this.documents.get(path);
    if (last && last.text === text) {
      this.stats.documentsReused++;
      if (last.headings) headings.set(path, last.headings);
      return last.claims;
    }
    const claims = parse();
    const ids = headings.get(path);
    this.documents.set(path, {
      text,
      claims,
      ...(ids ? { headings: ids } : {}),
    });
    return claims;
  }

  evaluate(claim: Claim, evaluate: () => Evaluated | undefined) {
    const last = this.results.get(claim);
    if (last && this.unaffected(claim, last[1])) {
      this.stats.claimsReused++;
      // Snapshot IDs are assigned once all reads in this pass are verified.
      return [
        last[0],
        { ...last[1], evidence: last[1].evidence.map((e) => ({ ...e })) },
      ] as Evaluated;
    }
    const current = evaluate();
    if (current?.[1].state === "valid") this.results.set(claim, current);
    else this.results.delete(claim);
    return current;
  }

  private unaffected(claim: Claim, result: Evaluation) {
    // File existence depends on inventory, not file contents. Fragments and
    // snippets also depend on the target's parsed contents.
    if (claim.kind === "file-link" && !claim.fragment) return true;
    if (claim.kind === "import") {
      return (
        !this.configurationChanged &&
        !!result.dependencies?.every((path) => !this.changed.has(path))
      );
    }
    return (
      result.evidence.length > 0 &&
      result.evidence.every((e) => e.path && !this.changed.has(e.path))
    );
  }
}
