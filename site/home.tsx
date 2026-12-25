import { useState, useEffect, useRef } from "react";
import { motion } from "motion/react";
import { EASE_OUT, Icon, Reveal, SNAP_SPRING, TAP, useCopy } from "./ui";
import { Examples } from "./examples";
import { Scanner } from "./scanner";

export type Setup = "cli" | "action";
type SetupProps = {
  setup: Setup;
  setSetup: (choice: Setup) => void;
  scrollToScan?: () => void;
};

function Snippet({
  id,
  label,
  code,
}: {
  id: string;
  label: string;
  code: string;
}) {
  const copy = useCopy();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="snippet">
      <pre className="body-6">
        <code id={id}>{code}</code>
      </pre>
      <motion.button
        type="button"
        className={
          copied ? "icon-button copy-btn is-copied" : "icon-button copy-btn"
        }
        aria-label={"Copy " + label}
        data-copy={id}
        whileTap={TAP}
        onClick={async () => {
          const ok = await copy(
            code,
            id === "workflow" ? "Workflow copied" : "Command copied",
          );
          if (ok) setCopied(true);
        }}
      >
        <motion.span
          key={copied ? "check" : "copy"}
          className="icon-swap"
          initial={{ scale: 0.72, opacity: 0.4 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={SNAP_SPRING}
        >
          <Icon name={copied ? "check" : "copy"} small />
        </motion.span>
      </motion.button>
    </div>
  );
}

const workflow = `name: Stale
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  docs:
    runs-on: ubuntu-latest
    steps:
      - uses: 0xque/stale@v1`;

function SetupPanel({ setup, setSetup }: SetupProps) {
  const [switched, setSwitched] = useState(false);
  function pick(next: Setup) {
    if (next === setup) return;
    setSwitched(true);
    setSetup(next);
  }
  return (
    <aside id="install" className="setup" aria-label="Setup">
      <div
        className="switch has-line"
        role="group"
        aria-label="Setup instructions"
      >
        <motion.button
          className="button-sm"
          type="button"
          whileTap={TAP}
          aria-pressed={setup === "cli"}
          aria-controls="cli"
          onClick={() => pick("cli")}
        >
          <Icon name="terminal" small />
          Local CLI
          {setup === "cli" && (
            <motion.span
              className="tab-line"
              layoutId="setup-line"
              transition={SNAP_SPRING}
              aria-hidden="true"
            />
          )}
        </motion.button>
        <motion.button
          className="button-sm"
          type="button"
          whileTap={TAP}
          aria-pressed={setup === "action"}
          aria-controls="action"
          onClick={() => pick("action")}
        >
          <Icon name="github-logo" small />
          GitHub Action
          {setup === "action" && (
            <motion.span
              className="tab-line"
              layoutId="setup-line"
              transition={SNAP_SPRING}
              aria-hidden="true"
            />
          )}
        </motion.button>
      </div>
      <motion.div
        id="cli"
        hidden={setup !== "cli"}
        key={setup === "cli" ? "cli-open" : "cli-closed"}
        initial={switched && setup === "cli" ? { opacity: 0, y: 8 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: EASE_OUT }}
      >
        <h3 className="heading-6">Check a private repo</h3>
        <p className="body-6">
          Run in your Git checkout with Node.js 22.13 or newer. Once installed,
          the CLI runs offline without sending files anywhere.
        </p>
        <Snippet
          id="cli-command"
          label="scan command"
          code="npx @0xque/stale scan"
        />
        <p className="body-6">To compare your working tree with HEAD, run</p>
        <Snippet
          id="check-command"
          label="check command"
          code="npx @0xque/stale check"
        />
        <a
          className="title-4 inline-cta"
          href="https://github.com/0xque/stale/blob/main/docs/cli.md"
        >
          Read the CLI reference
        </a>
      </motion.div>
      <motion.div
        id="action"
        hidden={setup !== "action"}
        key={setup === "action" ? "action-open" : "action-closed"}
        initial={switched && setup === "action" ? { opacity: 0, y: 8 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: EASE_OUT }}
      >
        <h3 className="heading-6">Check every pull request</h3>
        <p className="body-6">
          Save this as <code>.github/workflows/stale.yml</code>. The Action
          updates a single comment with links to the broken lines. Forks with
          read access still get annotations.
        </p>
        <Snippet id="workflow" label="workflow" code={workflow} />
        <a
          className="title-4 inline-cta"
          href="https://github.com/0xque/stale/blob/main/docs/ci.md"
        >
          Read the CI guide
        </a>
      </motion.div>
    </aside>
  );
}

function StatementBand() {
  return (
    <section className="tagline" aria-labelledby="tagline">
      <div className="wrap">
        <h2 id="tagline" className="heading-2">
          Fix the example
          <br />
          <span>before someone copies it.</span>
        </h2>
      </div>
    </section>
  );
}

function Benefits() {
  const scene = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = scene.current;
    if (!element) return;
    const media = matchMedia(
      "(min-width: 900px) and (min-height: 700px) and (prefers-reduced-motion: no-preference)",
    );
    let raf = 0;
    const update = () => {
      raf = 0;
      if (!media.matches) return;
      const sticky = element.firstElementChild as HTMLElement;
      const top = parseFloat(getComputedStyle(sticky).top);
      const distance = element.offsetHeight - sticky.offsetHeight;
      if (distance <= 0 || !Number.isFinite(top)) return;
      const progress = Math.max(
        0,
        Math.min(1, (top - element.getBoundingClientRect().top) / distance),
      );
      element.style.setProperty("--story-progress", String(progress));
      element.dataset.storyStep = String(Math.min(2, Math.floor(progress * 3)));
    };
    const schedule = () => {
      if (media.matches && !raf) raf = requestAnimationFrame(update);
    };
    const sync = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      if (media.matches) {
        element.dataset.storyReady = "";
        update();
      } else {
        delete element.dataset.storyReady;
        delete element.dataset.storyStep;
        element.style.removeProperty("--story-progress");
      }
    };
    sync();
    media.addEventListener("change", sync);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    const resize = new ResizeObserver(schedule);
    resize.observe(element);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(raf);
      media.removeEventListener("change", sync);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, []);
  return (
    <section className="benefit-story" aria-labelledby="problem" ref={scene}>
      <div className="wrap section two-col story-sticky">
        <div>
          <h2 id="problem" className="heading-3">
            Your tests pass.
            <br />
            The quickstart breaks.
          </h2>
          <p>
            Rename a script and the build still passes while a new contributor
            hits a dead command on line one. Stale checks the docs that depend
            on your code.
          </p>
          <div className="story-progress" aria-hidden="true">
            <div className="story-progress-track">
              <span />
            </div>
            <span className="story-count" />
          </div>
        </div>
        <ul className="benefits">
          <li>
            <Icon name="git-diff" />
            <h3 className="title-2">Look beyond the diff</h3>
            <p>
              Trace a change back to docs that reference it, even when nobody
              edited those files.
            </p>
          </li>
          <li>
            <Icon name="git-pull-request" />
            <h3 className="title-2">Keep the review focused</h3>
            <p>
              Compare revisions to separate new breaks from issues already on
              the base branch.
            </p>
          </li>
          <li>
            <Icon name="file-arrow-down" />
            <h3 className="title-2">Go straight to the fix</h3>
            <p>
              Jump to the exact line on GitHub. Download a patch when available
              and review locally.
            </p>
          </li>
        </ul>
      </div>
    </section>
  );
}

function Benchmark() {
  return (
    <Reveal className="proof" id="proof" label="study-title">
      <div className="wrap section two-col">
        <div>
          <h2 id="study-title" className="heading-3">
            33 verified findings
            <br />
            across 23 repos
          </h2>
          <p>
            In December 2026, Stale CLI 0.1.0 completed 83 of 100 scans of
            public TypeScript repositories. Selected findings were verified
            against the original files.
          </p>
          <p>
            That count covers verified examples in that sample. It does not
            measure accuracy across GitHub.
          </p>
          <a
            className="title-4 inline-cta"
            href="https://github.com/0xque/stale/blob/main/docs/benchmarks.md"
          >
            Read the benchmark
          </a>
        </div>
        <article
          className="evidence"
          aria-label="Selected findings from the benchmark"
        >
          <h3 className="title-3">Inspect the source lines</h3>
          <a
            className="body-6"
            href="https://github.com/vuejs/vue/blob/9e88707940088cb1f4cd7dd210c9168a50dc347c/.github/CONTRIBUTING.md#L49"
          >
            <span className="title-3">vuejs/vue</span>
            <span>Missing script</span>
            <code>CONTRIBUTING.md:49</code>
          </a>
          <a
            className="body-6"
            href="https://github.com/pixijs/pixijs/blob/279e1bbe570ed75f24371425715f4ec175f4f69f/src/__docs__/migrations/v8.md#L13"
          >
            <span className="title-3">pixijs/pixijs</span>
            <span>Missing heading</span>
            <code>v8.md:13</code>
          </a>
          <a
            className="body-6"
            href="https://github.com/mermaid-js/mermaid/blob/37aed1afb1cba9288486adfc4e586b4785714bb1/packages/docs/community/architecture.md#L112"
          >
            <span className="title-3">mermaid-js/mermaid</span>
            <span>Broken link</span>
            <code>architecture.md:112</code>
          </a>
        </article>
      </div>
    </Reveal>
  );
}

export function Home({ setup, setSetup, scrollToScan }: SetupProps) {
  return (
    <>
      <section className="hero wrap" aria-labelledby="heading">
        <h1 className="heading-1" id="heading">
          Catch broken docs
          <br />
          before you merge.
        </h1>
        <p className="intro body-3">
          Scan a public GitHub repo for broken links and outdated commands.
          Paste a pull request to see which lines your change broke.
        </p>

        <Scanner />
        <a href="#proof" className="proof-link caption-1">
          <Icon name="seal-check" small />
          <span>33 verified findings in 23 TypeScript repos</span>
        </a>
        <Examples />
      </section>
      <Benefits />
      <StatementBand />
      <Reveal className="wrap section two-col" id="how" label="how-title">
        <div>
          <h2 className="heading-3" id="how-title">
            How it works
          </h2>
          <ol className="steps">
            <li>
              <span className="step-num" aria-hidden="true">
                1
              </span>
              <h3 className="title-2">Choose what to scan</h3>
              <p>
                Paste a public repo, tree link, or pull request URL. To compare
                two releases, enter their tags as base and head.
              </p>
            </li>
            <li>
              <span className="step-num" aria-hidden="true">
                2
              </span>
              <h3 className="title-2">Check the source</h3>
              <p>
                Stale reads the files in each snapshot and verifies resolvable
                references. It never installs or runs your project.
              </p>
            </li>
            <li>
              <span className="step-num" aria-hidden="true">
                3
              </span>
              <h3 className="title-2">Review the lines</h3>
              <p>
                Inspect exact GitHub lines and see what went unchecked. Copy a
                link to rerun the same commit comparison.
              </p>
            </li>
          </ol>
        </div>

        <SetupPanel setup={setup} setSetup={setSetup} />
      </Reveal>
      <Benchmark />
      <Reveal className="wrap section faq" id="faq" label="faq-title">
        <h2 className="heading-3" id="faq-title">
          Common questions
        </h2>
        <div className="faq-group">
          <h3 className="title-4 faq-cat">Scope and privacy</h3>
          <details>
            <summary className="title-2">
              What does a single scan check?
            </summary>
            <p>
              Relative links, Markdown and MDX headings, supported navigation
              files, and package scripts (npm, pnpm, Yarn, Bun). It does not
              visit external links or judge prose meaning.{" "}
              <a href="https://github.com/0xque/stale/blob/main/docs/rules.md">
                See all rules
              </a>
              .
            </p>
          </details>
          <details>
            <summary className="title-2">
              Can I scan a private repository?
            </summary>
            <p>
              Use the{" "}
              <a href="#install" onClick={() => setSetup("cli")}>
                local CLI
              </a>{" "}
              in your checkout. The online scanner accepts public GitHub
              repositories only. Never paste tokens or credentials into the
              form.
            </p>
          </details>
          <details>
            <summary className="title-2">Does Stale run my code?</summary>
            <p>
              No. The web scanner downloads a public archive for each revision,
              reads files without installing dependencies or running scripts,
              and removes temporary files afterward.{" "}
              <a href="/privacy.html">Read the privacy policy</a>.
            </p>
          </details>
        </div>
        <div className="faq-group">
          <h3 className="title-4 faq-cat">CI and results</h3>
          <details>
            <summary className="title-2">
              When should I compare two revisions?
            </summary>
            <p>
              Compare branches, tags, or commits to see what changed. A base
              revision proves that a documented file path, CLI flag, or local
              export used to exist before disappearing.
            </p>
          </details>
          <details>
            <summary className="title-2">
              Will old issues block a pull request?
            </summary>
            <p>
              By default, the GitHub Action fails only on new confirmed errors.
              Existing issues stay out of the gate; incomplete checks fail so an
              interrupted scan cannot look clean.
            </p>
          </details>
          <details>
            <summary className="title-2">What does “unchecked” mean?</summary>
            <p>
              Stale could not verify a reference statically — dynamic headings,
              generated exports, or ambiguous workspace commands. Unchecked
              items count separately from valid ones.{" "}
              <a href="https://github.com/0xque/stale/blob/main/docs/configuration.md">
                Configure source mappings
              </a>
              .
            </p>
          </details>
          <details>
            <summary className="title-2">
              What if my repository is too large?
            </summary>
            <p>
              Online scans enforce file, size, and time limits and show up to
              100 findings. Run <code>npx @0xque/stale scan</code> locally for
              larger repos or full findings.
            </p>
          </details>
        </div>
      </Reveal>
      <Reveal className="wrap closing" label="closing-title">
        <h2 className="heading-2" id="closing-title">
          Which lines broke?
        </h2>
        <p>Check a public GitHub repo without an account or installation.</p>
        <div className="closing-actions">
          <a
            className="primary button-md"
            href="#repo"
            onClick={(event) => {
              if (!scrollToScan) return;
              event.preventDefault();
              event.stopPropagation();
              event.nativeEvent.stopPropagation();
              scrollToScan();
            }}
          >
            Scan a repo
            <Icon name="arrow-right" />
          </a>
          <a
            className="secondary button-md"
            href="#install"
            onClick={() => setSetup("action")}
          >
            Add GitHub Action
          </a>
        </div>
      </Reveal>
    </>
  );
}
