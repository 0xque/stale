import { useState, type ReactNode } from "react";
import { Icon } from "./ui";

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
  changed = false,
}: {
  file: string;
  icon: string;
  lines: readonly ReactNode[];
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
        <span id={changed ? "file" : undefined}>{file}</span>
        <span className="caption-4">{changed ? "Changed" : "Unchanged"}</span>
      </div>
      <pre className="lines body-6" id={changed ? "source" : "excerpt"}>
        {lines.map((line, i) => (
          <span key={numbers[i]} data-num={numbers[i]} className={styles[i]}>
            {line}
          </span>
        ))}
      </pre>
    </div>
  );
}

export function Examples() {
  const [current, select] = useState<(typeof examples)[number]>(examples[0]);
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
          changed
        />
        <div className="thread" aria-hidden="true">
          <svg viewBox="0 0 160 64" preserveAspectRatio="none">
            <path
              d="M0 4 C80 4 80 60 160 60"
              stroke="currentColor"
              fill="none"
              strokeWidth="1.5"
              strokeDasharray="5 4"
            />
          </svg>
          <img width="40" height="40" src="/favicon.svg" alt="" />
        </div>
        <Sheet file="README.md" icon="markdown-logo" lines={current.excerpt} />
      </div>
      <figcaption>
        <div
          role="group"
          aria-label="Choose an example"
          id="examples"
          className="caption-1"
        >
          {examples.map((item) => (
            <button
              type="button"
              key={item.label}
              aria-pressed={current === item}
              onClick={() => select(item)}
              className="button-sm"
            >
              {item.label}
            </button>
          ))}
        </div>
        <p className="body-6" aria-live="polite" id="diagnosis">
          {current.diagnosis}
        </p>
      </figcaption>
    </figure>
  );
}
