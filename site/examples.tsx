import { useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { BrandMark, EASE_OUT, Icon, SNAP_SPRING, TAP } from "./ui";

const examples = [
  {
    label: "Script",
    file: "package.json",
    docFile: "README.md",
    icon: "brackets-curly",
    sourceNums: ["14", "−", "+", "16", "17"],
    docNums: ["21", "22", "23", "24", "25"],
    bugLine: "24",
    source: [
      '"scripts": {',
      '  "dev": "vite",',
      '  "start": "vite",',
      '  "build": "vite build"',
      "}",
    ],
    excerpt: [
      "## Local development",
      "```sh",
      "npm install",
      <>
        npm run <mark>dev</mark>
      </>,
      "```",
    ],
    diagnosis: (
      <>
        Script renamed to <code>start</code>. <code>README.md:24</code> still
        runs <code>dev</code>.
      </>
    ),
  },
  {
    label: "Heading",
    file: "guide.md",
    docFile: "docs/index.md",
    icon: "markdown-logo",
    sourceNums: ["8", "−", "+", "10", "11"],
    docNums: ["39", "40", "41", "42", "43"],
    bugLine: "42",
    source: [
      "# Getting started",
      "## Setup",
      "## Install",
      "Run npm install.",
      "## Usage",
    ],
    excerpt: [
      "## More guides",
      "See the guide for",
      "instructions on",
      <>
        [setup](guide.md<mark>#setup</mark>)
      </>,
      "and local dev.",
    ],
    diagnosis: (
      <>
        Heading changed to <code>Install</code>. <code>docs/index.md:42</code>{" "}
        still links to <code>#setup</code>.
      </>
    ),
  },
  {
    label: "Export",
    file: "src/index.ts",
    docFile: "docs/sdk.md",
    icon: "file-ts",
    sourceNums: ["3", "−", "+", "5", "6"],
    docNums: ["11", "12", "13", "14", "15"],
    bugLine: "14",
    source: [
      "export {",
      "  client,",
      "  createClient,",
      "  connect",
      '} from "./sdk";',
    ],
    excerpt: [
      "```ts",
      "import {",
      "  connect,",
      <>
        {"  "}
        <mark>client</mark>,
      </>,
      '} from "@demo/sdk";',
    ],
    diagnosis: (
      <>
        Export renamed to <code>createClient</code>. <code>docs/sdk.md:14</code>{" "}
        still imports <code>client</code>.
      </>
    ),
  },
] as const;

function Sheet({
  file,
  icon,
  nums,
  lines,
  swapKey,
  direction,
  switched,
  changed = false,
}: {
  file: string;
  icon: string;
  nums: readonly string[];
  lines: readonly ReactNode[];
  swapKey: string;
  direction: number;
  switched: boolean;
  changed?: boolean;
}) {
  const styles = changed ? ["", "minus", "plus"] : ["", "", "", "stale"];
  return (
    <div className="sheet">
      <div className="sheet-head title-4">
        <Icon name={icon} small />
        <motion.span
          key={swapKey}
          id={changed ? "file" : undefined}
          initial={switched ? { opacity: 0, y: 4 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: EASE_OUT }}
        >
          {file}
        </motion.span>
        <span className="caption-4">{changed ? "Changed" : "Unchanged"}</span>
      </div>
      <pre className="lines body-6" id={changed ? "source" : "excerpt"}>
        {lines.map((line, i) => (
          <motion.span
            key={swapKey + "-" + nums[i]}
            data-num={nums[i]}
            className={styles[i]}
            initial={switched ? { opacity: 0, x: direction * 8 } : false}
            animate={{ opacity: 1, x: 0 }}
            transition={{
              duration: 0.26,
              delay: switched ? i * 0.028 : 0,
              ease: EASE_OUT,
            }}
          >
            {line}
          </motion.span>
        ))}
      </pre>
    </div>
  );
}

export function Examples() {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const [switched, setSwitched] = useState(false);
  const tabsRef = useRef<Array<HTMLButtonElement | null>>([]);
  const current = examples[index]!;
  const swapKey = switched ? current.label : "initial";

  function selectExample(idx: number, focus = false) {
    if (idx !== index) {
      setDirection(idx > index ? 1 : -1);
      setSwitched(true);
      setIndex(idx);
    }
    if (focus) tabsRef.current[idx]?.focus();
  }
  return (
    <figure
      className="example"
      aria-label="Example of a change that breaks documentation"
    >
      <div className="sheets">
        <Sheet
          file={current.file}
          icon={current.icon}
          nums={current.sourceNums}
          lines={current.source}
          swapKey={swapKey}
          direction={direction}
          switched={switched}
          changed
        />
        <div className="thread" aria-hidden="true">
          <motion.svg
            key={swapKey}
            viewBox="0 0 140 60"
            preserveAspectRatio="none"
            initial={
              switched ? { clipPath: "inset(0 100% 0 0)", opacity: 0.4 } : false
            }
            animate={{ clipPath: "inset(0 0% 0 0)", opacity: 1 }}
            transition={{ duration: 0.42, ease: EASE_OUT }}
          >
            <path
              d="M0 4 C70 4 70 56 140 56"
              stroke="currentColor"
              fill="none"
              strokeWidth="1.5"
              strokeDasharray="5 4"
            />
          </motion.svg>
          <motion.span
            key={swapKey}
            className="thread-node"
            initial={switched ? { scale: 0.82 } : false}
            animate={{ scale: 1 }}
            transition={SNAP_SPRING}
          >
            <BrandMark size={22} />
          </motion.span>
        </div>
        <Sheet
          file={current.docFile}
          icon="markdown-logo"
          nums={current.docNums}
          lines={current.excerpt}
          swapKey={swapKey}
          direction={direction}
          switched={switched}
        />
      </div>
      <figcaption>
        <div
          role="tablist"
          aria-label="Choose an example"
          id="examples"
          className="caption-1 has-thumb"
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") {
              event.preventDefault();
              selectExample((index + 1) % examples.length, true);
            } else if (event.key === "ArrowLeft") {
              event.preventDefault();
              selectExample(
                (index - 1 + examples.length) % examples.length,
                true,
              );
            } else if (event.key === "Home") {
              event.preventDefault();
              selectExample(0, true);
            } else if (event.key === "End") {
              event.preventDefault();
              selectExample(examples.length - 1, true);
            }
          }}
        >
          {examples.map((item, idx) => {
            const active = idx === index;
            return (
              <motion.button
                type="button"
                role="tab"
                ref={(el) => {
                  tabsRef.current[idx] = el;
                }}
                key={item.label}
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                whileTap={TAP}
                onClick={() => selectExample(idx)}
                className="button-sm"
              >
                {active && (
                  <motion.span
                    layoutId="example-thumb"
                    className="thumb"
                    transition={SNAP_SPRING}
                    aria-hidden="true"
                  />
                )}
                <span>{item.label}</span>
              </motion.button>
            );
          })}
        </div>
        <p className="body-6" aria-live="polite" id="diagnosis">
          <motion.span
            key={swapKey}
            className="diagnosis-text"
            initial={switched ? { opacity: 0, y: 5 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: EASE_OUT }}
          >
            {current.diagnosis}
          </motion.span>
        </p>
      </figcaption>
    </figure>
  );
}
