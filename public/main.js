(function () {
  var root = document.documentElement;
  var btn = document.getElementById("themebtn");
  var KEY = "stale-theme";
  var mq = window.matchMedia("(prefers-color-scheme: dark)");
  function stored() {
    try {
      var s = localStorage.getItem(KEY);
      return s === "light" || s === "dark" ? s : null;
    } catch (e) {
      return null;
    }
  }
  function apply(t) {
    root.setAttribute("data-theme", t);
    btn.setAttribute(
      "aria-label",
      t === "dark" ? "Switch to light theme" : "Switch to dark theme",
    );
    btn.title = t === "dark" ? "Light" : "Dark";
  }
  apply(root.getAttribute("data-theme") || (mq.matches ? "dark" : "light"));
  btn.addEventListener("click", function () {
    var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    apply(next);
    try {
      localStorage.setItem(KEY, next);
    } catch (e) {}
  });
  var onMq = function () {
    if (!stored()) apply(mq.matches ? "dark" : "light");
  };
  if (mq.addEventListener) mq.addEventListener("change", onMq);
  else if (mq.addListener) mq.addListener(onMq);

  // checks: native buttons with aria-expanded
  Array.prototype.forEach.call(document.querySelectorAll(".tgb"), function (b) {
    b.addEventListener("click", function () {
      var open = b.getAttribute("aria-expanded") === "true";
      b.setAttribute("aria-expanded", String(!open));
      var p = document.getElementById(b.getAttribute("aria-controls"));
      if (open) p.setAttribute("inert", "");
      else p.removeAttribute("inert");
    });
  });

  // the one subtle touch: the README line quietly goes stale after the page settles; hover replays it
  var pages = document.getElementById("pages");
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  var auto = false,
    hover = false;
  function sync() {
    pages.classList.toggle("stale", auto || hover);
  }
  pages.addEventListener("pointerenter", function () {
    hover = true;
    sync();
  });
  pages.addEventListener("pointerleave", function () {
    hover = false;
    sync();
  });
  if (reduced.matches) {
    auto = true;
    sync();
  } else {
    setTimeout(function () {
      auto = true;
      sync();
    }, 1400);
  }
})();
