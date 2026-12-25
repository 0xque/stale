import { Component, type ReactNode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import "lenis/dist/lenis.css";
import { App } from "./app";
import "./styles.css";

class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <main className="wrap crash-fallback">
        <h1 className="heading-3">Something went wrong.</h1>
        <p className="body-3">
          The page hit an unexpected error. Reload to start fresh, or run{" "}
          <code>npx @0xque/stale scan</code> locally.
        </p>
        <a className="primary button-md" href="/">
          Reload scanner
        </a>
      </main>
    );
  }
}

const root = document.getElementById("root")!;
const page = document.body.dataset.page;
const app = (
  <ErrorBoundary>
    <App
      page={
        page === "privacy" || page === "terms" || page === "404" ? page : "home"
      }
    />
  </ErrorBoundary>
);

if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);
