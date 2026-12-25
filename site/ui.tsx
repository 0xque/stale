import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import { flushSync } from "react-dom";

export const SNAP_SPRING = {
  type: "spring" as const,
  stiffness: 520,
  damping: 38,
  mass: 0.8,
};

export const EASE_OUT = [0.22, 1, 0.36, 1] as const;
export const TAP = { scale: 0.96 };

export function Icon({
  name,
  small = false,
  className = "",
}: {
  name: string;
  small?: boolean;
  className?: string;
}) {
  return (
    <svg
      className={["icon", small && "small", className]
        .filter(Boolean)
        .join(" ")}
      aria-hidden="true"
    >
      <use href={"/icons.svg#" + name} />
    </svg>
  );
}

export function ThemeButton() {
  const [theme, setTheme] = useState<"light" | "dark">();
  const [pulse, setPulse] = useState(0);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    function update() {
      let saved;
      try {
        saved = localStorage.getItem("stale-theme");
      } catch {
        /* Keep the system preference. */
      }
      setTheme(
        saved === "dark" || saved === "light"
          ? saved
          : media.matches
            ? "dark"
            : "light",
      );
    }
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
  }, [theme]);
  const next = theme === "light" ? "dark" : "light";
  const label = theme ? "Switch to " + next + " theme" : "Switch theme";
  function switchTheme(event: MouseEvent<HTMLButtonElement>) {
    const apply = () => {
      document.documentElement.dataset.theme = next;
      setTheme(next);
      setPulse((n) => n + 1);
    };
    try {
      localStorage.setItem("stale-theme", next);
    } catch {
      /* The choice still applies to this page. */
    }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const vt = (
      document as Document & {
        startViewTransition?: (cb: () => void) => { ready: Promise<void> };
      }
    ).startViewTransition;
    if (!vt || reduced) {
      apply();
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.hypot(
      Math.max(x, innerWidth - x),
      Math.max(y, innerHeight - y),
    );
    const transition = vt.call(document, () => flushSync(apply));
    transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${radius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 460,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => {
        /* Fallback already applied. */
      });
  }
  return (
    <button
      className="icon-button theme-btn"
      id="themebtn"
      type="button"
      title={label}
      aria-label={label}
      onClick={switchTheme}
    >
      <motion.svg
        className="icon"
        key={pulse}
        aria-hidden="true"
        initial={pulse > 0 ? { rotate: -75, scale: 0.78 } : false}
        animate={{ rotate: 0, scale: 1 }}
        transition={SNAP_SPRING}
      >
        <use className="light-only" href="/icons.svg#moon" />
        <use className="dark-only" href="/icons.svg#sun" />
      </motion.svg>
    </button>
  );
}

type Copy = (value: string, confirmation: string) => Promise<boolean>;
const Clipboard = createContext<Copy | null>(null);

export function useCopy() {
  const copy = useContext(Clipboard);
  if (!copy) throw new Error("Copy actions require ClipboardProvider");
  return copy;
}

function ManualCopy({ value, close }: { value: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    field.current?.select();
    return () => modal.close();
  }, []);
  return (
    <dialog
      className="manual-copy"
      ref={dialog}
      onClose={close}
      aria-label="Copy text"
    >
      <label>
        Clipboard unavailable. Select and copy the text below.
        <textarea readOnly value={value} ref={field} data-lenis-prevent="" />
      </label>
      <button type="button" className="primary button-md" onClick={close}>
        Close
      </button>
    </dialog>
  );
}

export function ClipboardProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<{ message: string } | null>(null);
  const [manual, setManual] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [notice]);
  const copy: Copy = async (value, confirmation) => {
    try {
      await navigator.clipboard.writeText(value);
      setNotice({ message: confirmation });
      return true;
    } catch {
      setNotice(null);
      setManual(value);
      return false;
    }
  };
  return (
    <Clipboard.Provider value={copy}>
      {children}
      <div className="notice-wrap" role="status" id="notice">
        <AnimatePresence mode="wait">
          {notice && (
            <motion.p
              key={notice.message}
              className="notice body-5"
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={{ duration: 0.24, ease: EASE_OUT }}
            >
              {notice.message}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
      {manual && <ManualCopy value={manual} close={() => setManual("")} />}
    </Clipboard.Provider>
  );
}

export function Reveal({
  children,
  className,
  label,
  id,
}: {
  children: ReactNode;
  className: string;
  label: string;
  id?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const [phase, setPhase] = useState("");
  useEffect(() => {
    if (
      matchMedia("(prefers-reduced-motion: reduce)").matches ||
      !("IntersectionObserver" in window)
    )
      return;
    const section = ref.current!;
    if (section.getBoundingClientRect().top < innerHeight) return;
    setPhase("waiting");
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setPhase("enter");
        observer.disconnect();
      }
    });
    observer.observe(section);
    return () => observer.disconnect();
  }, []);
  return (
    <section
      ref={ref}
      id={id}
      className={[className, phase].filter(Boolean).join(" ")}
      data-reveal=""
      aria-labelledby={label}
    >
      {children}
    </section>
  );
}
