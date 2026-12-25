# Contributing

Install Node.js 24 (recommended) or Node.js 22.13+, and Git, then run `npm ci --ignore-scripts`, `npm test`, `npm run typecheck`, `npm run lint`, and `npm run format:check`. Run `npm run test:pack` after building to exercise the installed CLI.

Use small fixture repositories with shell-independent commands. For a new confirmed finding, show exactly which snapshot proves the claim and which snapshot contradicts it. Add a relevant negative or unchecked case when extending proof. See [the rules](docs/rules.md) and [the benchmark](benchmark/RESULTS.md) for current support.

By contributing, you agree that your contribution is available under the [MIT License](LICENSE).

## Website and extensions

Run `npm run dev:site` to work on the React and TypeScript site. `npm run test:site` builds the HTML, opens Chromium at three viewport sizes and exercises scanning, comparison, accessibility, badge copying and patch download against a disposable Git fixture. Set `CHROME_BIN` if Chrome or Chromium is outside the standard locations.

Run `npm run package:extensions` to build the [local extensions](docs/extensions.md). The VS Code package includes a standalone copy of the scanner. Its build tests a link repair outside the checkout.

After changing existing checks, run `node benchmark/run.mjs` from a built checkout. Both comparison and standalone results must match the frozen synthetic labels. New rules also need positive and negative examples in the test suite.
