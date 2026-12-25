// Set the page color before CSS loads. React manages all subsequent changes.
(() => {
  let theme = matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
  try {
    const saved = localStorage.getItem("stale-theme");
    if (saved === "light" || saved === "dark") theme = saved;
  } catch {
    // Storage is optional.
  }
  document.documentElement.dataset.theme = theme;
})();
