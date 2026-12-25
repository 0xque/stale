import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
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
  return (
    <motion.button
      className="icon-button theme-btn"
      id="themebtn"
      type="button"
      title={label}
      aria-label={label}
      whileTap={TAP}
      onClick={() => {
        document.documentElement.dataset.theme = next;
        setTheme(next);
        try {
          localStorage.setItem("stale-theme", next);
        } catch {
          /* The choice still applies to this page. */
        }
      }}
    >
      <svg className="icon" aria-hidden="true">
        <use className="light-only" href="/icons.svg#moon" />
        <use className="dark-only" href="/icons.svg#sun" />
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
