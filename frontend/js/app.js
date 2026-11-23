// Hash-based router. Each page is an ES module exporting render(root, ctx).
import { api } from "./api.js";
import { clear, el, errorCard, loadingBlock, toast } from "./ui.js";

const ROUTES = {
  dashboard: { title: "Dashboard", load: () => import("./pages/dashboard.js") },
  transfer: { title: "New Transfer", load: () => import("./pages/transfer.js") },
  demo: { title: "Concurrency Demo", load: () => import("./pages/demo.js") },
  statements: { title: "Statements", load: () => import("./pages/statements.js") },
  reports: { title: "Reports", load: () => import("./pages/reports.js") },
  performance: { title: "Query Performance", load: () => import("./pages/performance.js") },
};
const DEFAULT_ROUTE = "dashboard";

const root = document.getElementById("app");
let navigationToken = 0;

function currentRoute() {
  const match = /^#\/([a-z]+)/.exec(window.location.hash);
  return match && ROUTES[match[1]] ? match[1] : null;
}

function markActiveNav(name) {
  document.querySelectorAll(".nav a").forEach((a) => {
    if (a.dataset.route === name) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
}

async function navigate() {
  const name = currentRoute();
  if (!name) {
    // Unknown or empty hash: replace it so Back does not trap the user.
    window.location.replace("#/" + DEFAULT_ROUTE);
    return;
  }
  const token = ++navigationToken;
  const route = ROUTES[name];
  markActiveNav(name);
  document.title = `${route.title} · Bank Transfer System`;
  clear(root).append(loadingBlock("Loading…"));

  const ctx = { isCurrent: () => token === navigationToken };
  try {
    const page = await route.load();
    if (!ctx.isCurrent()) return;
    clear(root);
    await page.render(root, ctx);
  } catch (err) {
    if (!ctx.isCurrent()) return;
    console.error(err);
    clear(root).append(errorCard(err && err.message ? err.message : "Unexpected error", navigate));
  }
}

async function checkApi() {
  const box = document.getElementById("api-status");
  const text = document.getElementById("api-status-text");
  try {
    const health = await api.get("/health");
    box.classList.add("ok");
    text.textContent = health.database === "up" ? "API online" : "API up, database down";
  } catch (err) {
    box.classList.add("down");
    text.textContent = "API offline";
  }
}

window.addEventListener("hashchange", navigate);
window.addEventListener("unhandledrejection", (event) => {
  console.error(event.reason);
  toast("Unexpected error: " + (event.reason && event.reason.message ? event.reason.message : "see console"), "error");
});

checkApi();
navigate();
