import { createRoot, hydrateRoot } from "react-dom/client";
import "lenis/dist/lenis.css";
import { App } from "./app";
import "./styles.css";

const root = document.getElementById("root")!;
const page = document.body.dataset.page;
const app = (
  <App
    page={
      page === "privacy" || page === "terms" || page === "404" ? page : "home"
    }
  />
);

if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);
