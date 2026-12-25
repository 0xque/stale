import { useState, useRef, useEffect } from "react";
import { ThemeButton, ClipboardProvider, Icon } from "./ui";
import { Home, type Setup } from "./home";
import { AuxiliaryPage } from "./auxiliary";

type Page = "home" | "privacy" | "terms" | "404";

export function App({ page }: { page: Page }) {
  const home = page === "home";
  const [setup, setSetup] = useState<Setup>("cli");
  const [open, setOpen] = useState(false);
  const first = useRef<HTMLAnchorElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    first.current?.focus();
    function close() {
      setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        close();
        toggle.current?.focus();
      }
    }
    const media = matchMedia("(max-width:760px)");
    media.addEventListener("change", close);
    document.addEventListener("keydown", onKey);
    return () => {
      media.removeEventListener("change", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <>
      <a className="skip title-3" href="#main" inert={open}>
        Skip to content
      </a>
      <header className="bar">
        <a
          className="brand heading-5"
          href="/"
          aria-current={home ? "page" : undefined}
        >
          <img src="/favicon.svg" width="28" height="28" alt="" />
          Stale
        </a>
        {home && (
          <nav
            className="title-4"
            aria-label="Main"
            id="menu"
            onClick={() => setOpen(false)}
          >
            <a ref={first} href="#how">
              How it works
            </a>
            <a href="#install" onClick={() => setSetup("cli")}>
              Setup
            </a>
            <a href="#faq">FAQ</a>
            <a href="https://github.com/0xque/stale">
              <Icon name="github-logo" />
              GitHub
              <Icon name="arrow-up-right" small />
            </a>
          </nav>
        )}
        <ThemeButton />
        {home && (
          <button
            className="icon-button"
            id="toggle"
            type="button"
            ref={toggle}
            aria-label="Menu"
            aria-controls="menu"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <span />
            <span />
          </button>
        )}
      </header>
      <main
        id="main"
        tabIndex={-1}
        className={home ? undefined : "wrap"}
        inert={open}
      >
        {home ? (
          <ClipboardProvider>
            <Home setup={setup} setSetup={setSetup} />
          </ClipboardProvider>
        ) : (
          <AuxiliaryPage page={page} />
        )}
      </main>
      <footer className="wrap footer caption-2" inert={open}>
        {home ? (
          <>
            <a className="brand heading-6" href="/">
              <img width="24" height="24" src="/favicon.svg" alt="" />
              Stale
            </a>
            <a href="https://github.com/0xque/stale">GitHub</a>
            <a href="https://github.com/0xque/stale/blob/main/docs/cli.md">
              Docs
            </a>
            <a href="https://github.com/0xque/stale/blob/main/LICENSE">
              MIT license
            </a>
          </>
        ) : (
          <a href="/">Stale</a>
        )}
        <a
          href="/privacy.html"
          aria-current={page === "privacy" ? "page" : undefined}
        >
          Privacy
        </a>
        <a
          href="/terms.html"
          aria-current={page === "terms" ? "page" : undefined}
        >
          Terms
        </a>
      </footer>
    </>
  );
}
