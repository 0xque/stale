import { useState, useRef, useEffect } from "react";
import Lenis from "lenis";
import { MotionConfig, motion } from "motion/react";
import {
  BrandMark,
  ThemeButton,
  ClipboardProvider,
  Icon,
  SNAP_SPRING,
} from "./ui";
import { Home, type Setup } from "./home";
import { AuxiliaryPage } from "./auxiliary";

type Page = "home" | "privacy" | "terms" | "404";

const navItems = [
  { href: "#how", label: "How it works" },
  { href: "#install", label: "Setup" },
  { href: "#faq", label: "FAQ" },
] as const;

export function App({ page }: { page: Page }) {
  const home = page === "home";
  const [setup, setSetup] = useState<Setup>("cli");
  const [open, setOpen] = useState(false);
  const [hoveredNav, setHoveredNav] = useState<string | null>(null);
  const [activeNav, setActiveNav] = useState<string | null>(null);
  const headerRef = useRef<HTMLElement>(null);
  const first = useRef<HTMLAnchorElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    if (!home) return;
    function updateActive() {
      const y = window.scrollY + 180;
      const how = document.getElementById("how");
      const install = document.getElementById("install");
      const faq = document.getElementById("faq");
      const howTop = how?.offsetTop ?? Infinity;
      const installTop = install?.offsetTop ?? Infinity;
      const faqTop = faq?.offsetTop ?? Infinity;
      if (y >= faqTop) setActiveNav("#faq");
      else if (window.innerWidth <= 760 && install && y >= installTop - 40) {
        setActiveNav("#install");
      } else if (y >= howTop) setActiveNav("#how");
      else setActiveNav(null);
    }
    updateActive();
    window.addEventListener("scroll", updateActive, { passive: true });
    window.addEventListener("resize", updateActive, { passive: true });
    return () => {
      window.removeEventListener("scroll", updateActive);
      window.removeEventListener("resize", updateActive);
    };
  }, [home]);

  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    function syncHeight() {
      document.documentElement.style.setProperty(
        "--header-h",
        Math.ceil(header!.getBoundingClientRect().bottom) + "px",
      );
    }
    syncHeight();
    const ro = new ResizeObserver(syncHeight);
    ro.observe(header);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty("--header-h");
    };
  }, [open]);

  function scrollToScan() {
    const focusRepo = () => {
      const input = document.getElementById("repo") as HTMLInputElement | null;
      input?.focus({ preventScroll: true });
      input?.select();
    };
    if (lenisRef.current && window.scrollY > 4) {
      lenisRef.current.scrollTo(0, { duration: 0.6, onComplete: focusRepo });
    } else {
      window.scrollTo({ top: 0, behavior: "auto" });
      focusRepo();
    }
  }

  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    function setupLenis() {
      lenisRef.current?.destroy();
      lenisRef.current = null;
      if (media.matches) return;
      lenisRef.current = new Lenis({
        autoRaf: true,
        lerp: 0.14,
        smoothWheel: true,
        anchors: { offset: -84 },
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
      <header className="bar" ref={headerRef}>
        <a
          className="brand title-3"
          href="/"
          aria-current={home ? "page" : undefined}
        >
          <BrandMark size={20} />
          <span>Stale</span>
        </a>
        {home && (
          <>
            <span className="bar-sep" aria-hidden="true" />
            <nav
              className="title-4"
              aria-label="Main"
              id="menu"
              data-lenis-prevent=""
              onClick={() => setOpen(false)}
              onMouseLeave={() => setHoveredNav(null)}
            >
              {navItems.map((item, i) => {
                const current = hoveredNav ?? activeNav;
                const isActive = current === item.href;
                return (
                  <a
                    key={item.href}
                    ref={i === 0 ? first : undefined}
                    href={item.href}
                    className={
                      activeNav === item.href ? "is-active" : undefined
                    }
                    onMouseEnter={() => setHoveredNav(item.href)}
                    onFocus={() => setHoveredNav(item.href)}
                  >
                    {isActive && (
                      <motion.span
                        className="nav-pill-hover"
                        layoutId="nav-hover"
                        transition={SNAP_SPRING}
                        aria-hidden="true"
                      />
                    )}
                    <span>{item.label}</span>
                  </a>
                );
              })}
              <a
                href="https://github.com/0xque/stale"
                onMouseEnter={() => setHoveredNav("github")}
                onFocus={() => setHoveredNav("github")}
              >
                {(hoveredNav ?? activeNav) === "github" && (
                  <motion.span
                    className="nav-pill-hover"
                    layoutId="nav-hover"
                    transition={SNAP_SPRING}
                    aria-hidden="true"
                  />
                )}
                <Icon name="github-logo" small />
                <span>GitHub</span>
              </a>
            </nav>
          </>
        )}
        <span className="bar-sep" aria-hidden="true" />
        <div className="bar-actions">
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
        </div>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className={home ? undefined : "wrap"}
        inert={open}
      >
        {home ? (
          <ClipboardProvider>
            <Home
              setup={setup}
              setSetup={setSetup}
              scrollToScan={scrollToScan}
            />
          </ClipboardProvider>
        ) : (
          <AuxiliaryPage page={page} />
        )}
      </main>
      <footer className="footer-band" inert={open}>
        <div className="wrap footer caption-2">
          <div className="footer-brand">
            <a className="brand title-2" href="/">
              <BrandMark size={20} />
              <span>Stale</span>
            </a>
            {home && (
              <span className="footer-note">
                Deterministic doc checks. Zero LLM guesswork.
              </span>
            )}
          </div>
          <div className="footer-groups">
            {home && (
              <div className="footer-links">
                <a href="https://github.com/0xque/stale">GitHub</a>
                <a href="https://github.com/0xque/stale/blob/main/docs/cli.md">
                  Docs
                </a>
                <a href="https://github.com/0xque/stale/blob/main/LICENSE">
                  MIT license
                </a>
              </div>
            )}
            <div className="footer-links">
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
            </div>
          </div>
        </div>
      </footer>
    </MotionConfig>
  );
}
