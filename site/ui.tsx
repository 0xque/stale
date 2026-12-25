import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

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
    <button
      className="icon-button"
      id="themebtn"
      type="button"
      title={label}
      aria-label={label}
      onClick={() => {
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
    </button>
  );
}

type Copy = (value: string, confirmation: string) => Promise<void>;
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
        <textarea readOnly value={value} ref={field} />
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
    } catch {
      setNotice(null);
      setManual(value);
    }
  };
  return (
    <Clipboard.Provider value={copy}>
      {children}
      <p className="notice body-5" id="notice" role="status">
        {notice?.message}
      </p>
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
