import { useState, useRef, useEffect } from "react";
import Lenis from "lenis";
import { MotionConfig, motion } from "motion/react";
import { ThemeButton, ClipboardProvider, Icon, SNAP_SPRING } from "./ui";
import { Home, type Setup } from "./home";
import { AuxiliaryPage } from "./auxiliary";

type Page = "home" | "privacy" | "terms" | "404";

const navItems = [
  { href: "#how", label: "How it works" },
  { href: "#install", label: "Setup", setup: true },
  { href: "#faq", label: "FAQ" },
] as const;

export function App({ page }: { page: Page }) {
  const home = page === "home";
  const [setup, setSetup] = useState<Setup>("cli");
  const [open, setOpen] = useState(false);
  const [hoveredNav, setHoveredNav] = useState<string | null>(null);
  const first = useRef<HTMLAnchorElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    function setupLenis() {
      lenisRef.current?.destroy();
      lenisRef.current = null;
      if (media.matches) return;
      lenisRef.current = new Lenis({
        autoRaf: true,
        lerp: 0.1,
        smoothWheel: true,
        anchors: { offset: -88 },
      });
    }
    setupLenis();
    media.addEventListener("change", setupLenis);
    return () => {
      media.removeEventListener("change", setupLenis);
      lenisRef.current?.destroy();
      lenisRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (open) lenisRef.current?.stop();
    else lenisRef.current?.start();
  }, [open]);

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
    <MotionConfig reducedMotion="user">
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
            data-lenis-prevent=""
            onClick={() => setOpen(false)}
            onMouseLeave={() => setHoveredNav(null)}
          >
            {navItems.map((item, i) => (
              <a
                key={item.href}
                ref={i === 0 ? first : undefined}
                href={item.href}
                onMouseEnter={() => setHoveredNav(item.href)}
                onFocus={() => setHoveredNav(item.href)}
                onClick={"setup" in item ? () => setSetup("cli") : undefined}
              >
                {hoveredNav === item.href && (
                  <motion.span
                    className="nav-pill-hover"
                    layoutId="nav-hover"
                    transition={SNAP_SPRING}
                    aria-hidden="true"
                  />
                )}
                <span>{item.label}</span>
              </a>
            ))}
            <a
              href="https://github.com/0xque/stale"
              onMouseEnter={() => setHoveredNav("github")}
              onFocus={() => setHoveredNav("github")}
            >
              {hoveredNav === "github" && (
                <motion.span
                  className="nav-pill-hover"
                  layoutId="nav-hover"
                  transition={SNAP_SPRING}
                  aria-hidden="true"
                />
              )}
              <Icon name="github-logo" />
              <span>GitHub</span>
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
    </MotionConfig>
  );
}
