import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { AnimatePresence, motion } from "motion/react";

export const SNAP_SPRING = {
  type: "spring" as const,
  stiffness: 520,
  damping: 38,
  mass: 0.8,
};

export const EASE_OUT = [0.22, 1, 0.36, 1] as const;
export const TAP = { scale: 0.97 };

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

export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="brand-mark"
    >
      <rect
        x="4"
        y="6"
        width="16"
        height="4"
        rx="1.5"
        fill="currentColor"
        opacity="0.32"
      />
      <rect x="4" y="14" width="24" height="4" rx="1.5" fill="var(--spot)" />
      <rect x="4" y="22" width="14" height="4" rx="1.5" fill="currentColor" />
      <circle cx="24" cy="24" r="3" fill="var(--spot)" />
    </svg>
  );
}

export function ThemeButton() {
  const [theme, setTheme] = useState<"light" | "dark">();
  const maskId = useId() + "-crescent";
  const transitioning = useRef(false);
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
    if (transitioning.current) return;
    const root = document.documentElement;
    const nextTheme = root.dataset.theme === "light" ? "dark" : "light";
    const update = () => {
      root.dataset.theme = nextTheme;
      flushSync(() => setTheme(nextTheme));
      try {
        localStorage.setItem("stale-theme", nextTheme);
      } catch {
        /* The choice still applies to this page. */
      }
    };
    if (
      !document.startViewTransition ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      update();
      return;
    }
    const { left, top, width, height } =
      event.currentTarget.getBoundingClientRect();
    const x = left + width / 2;
    const y = top + height / 2;
    const radius = Math.hypot(
      Math.max(x, innerWidth - x),
      Math.max(y, innerHeight - y),
    );
    root.style.setProperty("--stale-reveal-origin", `${x}px ${y}px`);
    root.style.setProperty("--stale-reveal-radius", `${Math.ceil(radius)}px`);
    root.classList.add("stale-theme-reveal");
    transitioning.current = true;
    const cleanup = () => {
      root.classList.remove("stale-theme-reveal");
      root.style.removeProperty("--stale-reveal-origin");
      root.style.removeProperty("--stale-reveal-radius");
      transitioning.current = false;
    };
    try {
      const transition = document.startViewTransition(update);
      void transition.finished.then(cleanup, cleanup);
      void transition.ready.catch(() => {});
    } catch {
      cleanup();
      update();
    }
  }
  return (
    <motion.button
      className="icon-button theme-btn"
      id="themebtn"
      type="button"
      title={label}
      aria-label={label}
      whileTap={TAP}
      onClick={switchTheme}
    >
      <svg
        className="q-theme-morph"
        width="19"
        height="19"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <mask
            id={maskId}
            maskUnits="userSpaceOnUse"
            x="0"
            y="0"
            width="24"
            height="24"
            style={{ maskType: "luminance" }}
          >
            <rect width="24" height="24" fill="white" />
            <circle
              className="q-theme-cut"
              cx="25"
              cy="-1"
              r="8.5"
              fill="black"
            />
          </mask>
        </defs>
        <g className="q-theme-body">
          <circle
            className="q-theme-disc"
            cx="12"
            cy="12"
            r="5.3"
            fill="currentColor"
            mask={`url(#${maskId})`}
          />
          <g
            className="q-theme-rays"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
          >
            {Array.from({ length: 8 }, (_, index) => (
              <path
                key={index}
                d="M12 1.8v2.3"
                transform={`rotate(${index * 45} 12 12)`}
              />
            ))}
          </g>
        </g>
      </svg>
    </motion.button>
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
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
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
  return (
    <section id={id} className={className} aria-labelledby={label}>
      {children}
    </section>
  );
}
