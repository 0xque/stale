# Scan a public repository

Paste a public GitHub repository URL, an owner/repository name or a pull request URL into [Stale](https://stale-landing.vercel.app/). A repository scan checks the default branch. A PR scan compares the head commit with its merge base, including documentation outside the PR diff. Private repositories stay on the [local CLI](../README.md#run-locally).

## Compare and share

Open **Compare revisions** to enter a branch, tag or commit SHA. The second revision on its own selects a single snapshot. A base with a blank head compares that base with HEAD. Explicit revisions compare the two snapshots directly.

| Open a scan                                                                                     | Selection              |
| ----------------------------------------------------------------------------------------------- | ---------------------- |
| [Repository](https://stale-landing.vercel.app/scan/0xque/stale)                                 | Current default branch |
| [Release](https://stale-landing.vercel.app/scan/0xque/stale?ref=v0.2.1)                         | Tag v0.2.1             |
| [Release comparison](https://stale-landing.vercel.app/scan/0xque/stale?base=v0.2.0&head=v0.2.1) | Two exact tags         |
| [Pull request](https://stale-landing.vercel.app/scan/0xque/stale?pr=3)                          | PR number 3            |

**Copy scan link** pins the resolved commit or pair of commits. Opening that link runs the check again. GitHub needs to keep those commits accessible. **Copy README badge** creates Markdown for the single head commit. Copy a new badge when you want it to reflect a later revision.

## Read a report

Select a finding to open its document line at the checked commit. **Coverage by rule** separates checked and unchecked references. **Explore dependencies** lets you select a source file and jump to documentation that refers to it, including references that still work.

**Download patch** appears when a repair is verifiable. In a checkout of the same head revision, inspect the patch and run `git apply --check FILE.patch` before applying it with `git apply FILE.patch`. The site never writes to GitHub.

Reports include up to 100 findings and 1,000 dependency references. The scanner reads public GitHub archives with [size and time limits](../SECURITY.md#public-scans). Large repositories, rate-limited requests or unavailable commits can require a local scan.

## Run the site from source

Install with `npm ci --ignore-scripts` in the Stale checkout and run `npm run dev:site`. The Vite server serves the React frontend and the same scan and badge endpoints as production. Restart the server after changing the compiled core. Use `npm run test:site` for a production build and local Chromium tests. `CHROME_BIN` can select the executable.

The deployment builds with `npm run build:site`. The rendered HTML and browser assets go to `site-dist`. The Vercel project also needs the API handlers, web service and compiled analysis worker. Deploy from the project root with the included Vercel configuration.
