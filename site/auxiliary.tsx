import { Icon } from "./ui";
function Privacy() {
  return (
    <>
      <h1 className="heading-2">Privacy policy</h1>
      <p>
        Stale checks public GitHub repositories. Keep private repositories on
        your machine and use the local CLI.
      </p>

      <h2 className="heading-6">Online scans</h2>
      <p>
        The scanner receives the repository name or URL and any revisions or
        pull request number you provide. The server requests public data from
        GitHub, reads the archives in temporary directories and removes those
        files after the scan. The app returns results to your browser without
        keeping a report history.
      </p>
      <h2 className="heading-6">Shared links and badges</h2>
      <p>
        Scan links include repository and revision details. Anyone who opens one
        can request a new scan. A README badge sends the repository name and
        commit to the service when a browser or image proxy loads it. Never
        include credentials in URLs or form fields.
      </p>
      <h2 className="heading-6">Site preferences and hosting</h2>
      <p>
        If you switch themes, the site saves your choice in browser storage. You
        can reset it by clearing site data. Stale uses local fonts and no
        advertising or analytics scripts. The hosting provider may log requests,
        including IP addresses and URLs, for service operation.
      </p>
      <p>
        For questions, contact the maintainers through{" "}
        <a href="https://github.com/0xque/stale">the project on GitHub</a>. Keep
        private data out of public issues.
      </p>
    </>
  );
}
function Terms() {
  return (
    <>
      <h1 className="heading-2">Terms of use</h1>
      <p>
        Use the online scanner for public GitHub repositories and pull requests.
        Keep credentials and private code out of the service.
      </p>

      <h2 className="heading-6">Using the scanner</h2>
      <p>
        Respect repository licenses and the service’s scan limits. Avoid
        automated traffic that interferes with other scans. The service can
        return an incomplete result or become unavailable.
      </p>
      <h2 className="heading-6">Reviewing results</h2>
      <p>
        Stale checks static references and may miss problems or report an
        intentional example. Check findings against the original code and review
        any patch before applying it. A clean report does not guarantee that a
        project or its documentation works.
      </p>
      <h2 className="heading-6">Source and licenses</h2>
      <p>
        Stale is available under the{" "}
        <a href="https://github.com/0xque/stale/blob/main/LICENSE">
          MIT license
        </a>
        . This site uses{" "}
        <a href="/fonts/schibsted-grotesk-OFL.txt">Schibsted Grotesk</a>,{" "}
        <a href="/fonts/chivo-mono-OFL.txt">Chivo Mono</a> and{" "}
        <a href="/phosphor-LICENSE.txt">Phosphor icons</a>. See the{" "}
        <a href="/privacy.html">privacy policy</a> for how scans work.
      </p>
    </>
  );
}
function Missing() {
  return (
    <>
      <p className="data title-3">404</p>
      <h1 className="heading-2">This link went stale.</h1>
      <p>
        The page may have moved, or the address may be incomplete. Shared scan
        links follow <code>/scan/owner/repo</code>.
      </p>
    </>
  );
}
export function AuxiliaryPage({ page }: { page: "privacy" | "terms" | "404" }) {
  return (
    <>
      {page === "privacy" ? (
        <Privacy />
      ) : page === "terms" ? (
        <Terms />
      ) : (
        <Missing />
      )}
      <div className="subpage-actions">
        <a className="primary button-md" href="/">
          <Icon name="arrow-left" />
          Back to scanner
        </a>
        {page === "404" && (
          <>
            <a
              className="secondary button-md"
              href="https://github.com/0xque/stale/blob/main/docs/cli.md"
            >
              Read docs
            </a>
            <a
              className="secondary button-md"
              href="https://github.com/0xque/stale"
            >
              GitHub
            </a>
          </>
        )}
      </div>
    </>
  );
}
