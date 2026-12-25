import { scanLink } from "./target.mjs";

const meta = (key) =>
  document.querySelector(
    'meta[name="octolytics-dimension-repository_' + key + '"]',
  )?.content;
let item;
let anchor;
function update() {
  const target = scanLink(location.pathname, meta("nwo"), meta("public"));
  const menu = document.querySelector(
    '[data-testid="repo-header-actions"], ul.pagehead-actions',
  );
  if (!target || !menu) {
    item?.remove();
    return;
  }
  if (!item || item.parentElement !== menu) {
    item?.remove();
    item = document.createElement(menu.matches("ul,ol") ? "li" : "div");
    item.dataset.staleAction = "scan";
    anchor = document.createElement("a");
    anchor.className = "btn btn-sm";
    anchor.target = "_blank";
    anchor.rel = "noreferrer noopener";
    anchor.title = "Check public documentation with Stale";
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 32 32");
    svg.setAttribute("class", "octicon");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("fill", "#e24c2a");
    path.setAttribute(
      "d",
      "M2 9 16 2l14 7-14 7L2 9Zm0 7 4.5-2.25L16 18.5l9.5-4.75L30 16l-14 7L2 16Zm0 7 4.5-2.25L16 25.5l9.5-4.75L30 23l-14 7L2 23Z",
    );
    svg.append(path);
    anchor.append(svg, " Scan docs");
    item.append(anchor);
    menu.prepend(item);
  }
  if (anchor.href !== target) anchor.href = target;
}

let queued = false;
function schedule() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    update();
  });
}
new MutationObserver(schedule).observe(document.documentElement, {
  childList: true,
  subtree: true,
  attributeFilter: ["content"],
});
addEventListener("popstate", schedule);
document.addEventListener("turbo:load", schedule);
update();
