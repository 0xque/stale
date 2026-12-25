import { useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { EASE_OUT, Icon, SNAP_SPRING, TAP } from "./ui";

const examples = [
  {
    label: "Script",
    file: "package.json",
    icon: "brackets-curly",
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
        The script was renamed to <code>start</code>. Line 15 still tells
        readers to run <code>dev</code>.
      </>
    ),
  },
  {
    label: "Heading",
    file: "guide.md",
    icon: "markdown-logo",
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
      "and local development.",
    ],
    diagnosis: (
      <>
        The heading changed to <code>Install</code>. Line 15 still links to{" "}
        <code>#setup</code>.
      </>
    ),
  },
  {
    label: "Export",
    file: "index.ts",
    icon: "file-ts",
    source: [
      "export {",
      "  client,",
      "  createClient,",
      "  connect",
      '} from "./sdk"',
    ],
    excerpt: [
      "## First request",
      "```ts",
      "import {",
      <>
        {"  "}
        <mark>client</mark>
      </>,
      '} from "@demo/sdk"',
    ],
    diagnosis: (
      <>
        The package now exports <code>createClient</code>. Line 15 still imports{" "}
        <code>client</code>.
      </>
    ),
  },
] as const;

function Sheet({
  file,
  icon,
  lines,
  swapKey,
  direction,
  switched,
  changed = false,
}: {
  file: string;
  icon: string;
  lines: readonly ReactNode[];
  swapKey: string;
  direction: number;
  switched: boolean;
  changed?: boolean;
}) {
  const numbers = changed
    ? ["6", "−", "+", "8", "9"]
    : ["12", "13", "14", "15", "16"];
  const styles = changed ? ["", "minus", "plus"] : ["", "", "", "stale"];
  return (
    <div className="sheet">
      <div className="sheet-head title-4">
        <Icon name={icon} />
        <motion.span
          key={swapKey}
          id={changed ? "file" : undefined}
          initial={switched ? { opacity: 0, y: 4 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: EASE_OUT }}
        >
          {file}
        </motion.span>
        <span className="caption-4">{changed ? "Changed" : "Unchanged"}</span>
      </div>
      <pre className="lines body-6" id={changed ? "source" : "excerpt"}>
        {lines.map((line, i) => (
          <motion.span
            key={swapKey + "-" + numbers[i]}
            data-num={numbers[i]}
            className={styles[i]}
            initial={switched ? { opacity: 0, x: direction * 8 } : false}
            animate={{ opacity: 1, x: 0 }}
            transition={{
              duration: 0.28,
              delay: switched ? i * 0.032 : 0,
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
  const current = examples[index]!;
  const swapKey = switched ? current.label : "initial";
  return (
    <figure
      className="example"
      aria-label="Example of a change that breaks documentation"
    >
      <div className="sheets">
        <Sheet
          file={current.file}
          icon={current.icon}
          lines={current.source}
          swapKey={swapKey}
          direction={direction}
          switched={switched}
          changed
        />
        <div className="thread" aria-hidden="true">
          <motion.svg
            key={swapKey}
            viewBox="0 0 160 64"
            preserveAspectRatio="none"
            initial={
              switched ? { clipPath: "inset(0 100% 0 0)", opacity: 0.4 } : false
            }
            animate={{ clipPath: "inset(0 0% 0 0)", opacity: 1 }}
            transition={{ duration: 0.45, ease: EASE_OUT }}
          >
            <path
              d="M0 4 C80 4 80 60 160 60"
              stroke="currentColor"
              fill="none"
              strokeWidth="1.5"
              strokeDasharray="5 4"
            />
          </motion.svg>
          <motion.img
            key={swapKey}
            width="40"
            height="40"
            src="/favicon.svg"
            alt=""
            initial={switched ? { scale: 0.78, rotate: -10 } : false}
            animate={{ scale: 1, rotate: 0 }}
            transition={SNAP_SPRING}
          />
        </div>
        <Sheet
          file="README.md"
          icon="markdown-logo"
          lines={current.excerpt}
          swapKey={swapKey}
          direction={direction}
          switched={switched}
        />
      </div>
      <figcaption>
        <div
          role="group"
          aria-label="Choose an example"
          id="examples"
          className="caption-1 has-thumb"
        >
          {examples.map((item, idx) => {
            const active = idx === index;
            return (
              <motion.button
                type="button"
                key={item.label}
                aria-pressed={active}
                whileTap={TAP}
                onClick={() => {
                  if (idx === index) return;
                  setDirection(idx > index ? 1 : -1);
                  setSwitched(true);
                  setIndex(idx);
                }}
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
            initial={switched ? { opacity: 0, y: 6 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, ease: EASE_OUT }}
          >
            {current.diagnosis}
          </motion.span>
        </p>
      </figcaption>
    </figure>
  );
}
