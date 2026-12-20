// Hash-based router. Each page is an ES module exporting render(root, ctx).
import { api } from "./api.js";
import { clear, el, errorCard, field, formatMoney, loadingBlock, toast } from "./ui.js";

const ROUTES = {
  dashboard: { title: "Dashboard", load: () => import("./pages/dashboard.js") },
  transfer: { title: "New Transfer", load: () => import("./pages/transfer.js") },
  demo: { title: "Concurrency Demo", load: () => import("./pages/demo.js") },
  statements: { title: "Statements", load: () => import("./pages/statements.js") },
  addcustomer: { title: "Add customer", load: () => import("./pages/add-customer.js") },
};
const DEFAULT_ROUTE = "dashboard";
const ADMIN_ROUTES = new Set(["demo", "addcustomer"]);

const root = document.getElementById("app");
const nav = document.querySelector(".nav");
const identityStatus = document.getElementById("identity-status");
const logoutButton = document.getElementById("auth-logout");
let navigationToken = 0;
let identity = null;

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
  if (!identity) {
    renderLogin(ADMIN_ROUTES.has(currentRoute()) ? "admin" : "customer");
    return;
  }
  root.classList.remove("login-page");
  const name = currentRoute();
  if (!name) {
    // Unknown or empty hash: replace it so Back does not trap the user.
    window.location.replace("#/" + DEFAULT_ROUTE);
    return;
  }
  const token = ++navigationToken;
  const route = ROUTES[name];
  if (ADMIN_ROUTES.has(name) && identity.role !== "admin") {
    markActiveNav(name);
    clear(root).append(
      errorCard(`Administrator login required for ${name === "demo" ? "the concurrency demo" : "customer creation"}.`, () => {
        api.post("/auth/logout").then(() => {
          identity = null;
          updateAuthUi();
          renderLogin("admin");
        }).catch((err) => toast(err.message, "error"));
      }),
    );
    return;
  }
  markActiveNav(name);
  document.title = `${route.title} · Bank Transfer System`;
  clear(root).append(loadingBlock("Loading…"));

  const ctx = { isCurrent: () => token === navigationToken };
  try {
    const page = await route.load();
    if (!ctx.isCurrent()) return;
    clear(root);
    await page.render(root, { ...ctx, identity });
  } catch (err) {
    if (!ctx.isCurrent()) return;
    console.error(err);
    clear(root).append(errorCard(err && err.message ? err.message : "Unexpected error", navigate));
  }
}

function updateAuthUi() {
  document.body.classList.toggle("login-screen", !identity);
  nav.hidden = !identity;
  clear(identityStatus);
  if (identity) {
    identityStatus.append(
      el("span", { class: "identity-name" }, identity.role === "admin" ? "Administrator" : identity.full_name),
      el("span", { class: "identity-role" }, identity.role),
    );
  }
  logoutButton.hidden = !identity;
  const demoLink = nav.querySelector('[data-route="demo"]');
  demoLink.hidden = Boolean(identity && identity.role !== "admin");
  nav.querySelector('[data-route="addcustomer"]').hidden = Boolean(identity && identity.role !== "admin");
}

function renderLogin(defaultRole = "customer") {
  root.classList.add("login-page");
  const role = el("fieldset", { class: "login-role" },
    el("legend", {}, "Sign in as"),
    el("div", { class: "seg login-role-segment" },
      el("label", {},
        el("input", { type: "radio", name: "login-role", value: "customer", checked: defaultRole === "customer" }),
        el("span", {}, "Customer")),
      el("label", {},
        el("input", { type: "radio", name: "login-role", value: "admin", checked: defaultRole === "admin" }),
        el("span", {}, "Admin"))));
  const selectedRole = () => role.querySelector('input[name="login-role"]:checked').value;
  const email = el("input", {
    type: "email",
    autocomplete: "username",
    placeholder: defaultRole === "admin" ? "admin@localhost" : "you@example.com",
    required: true,
    maxlength: 254,
  });
  const password = el("input", { id: "login-password", type: "password", autocomplete: "current-password", required: true, maxlength: 128 });
  const passwordToggle = el("button", { class: "password-toggle", type: "button", "aria-label": "Show password", "aria-controls": password.id },
    el("span", { class: "password-eye-icon", "aria-hidden": "true" }));
  const passwordField = el("div", { class: "field" },
    el("label", { for: password.id }, "Password"),
    el("div", { class: "password-control" }, password, passwordToggle));
  const submit = el("button", { class: "btn primary", type: "submit" }, "Log in");
  const message = el("p", { class: "login-message", role: "alert", "aria-live": "polite" });
  const form = el("form", { class: "card login-card" },
    el("div", { class: "login-form-heading" },
      el("h1", {}, "Welcome back"),
      el("p", {}, "Sign in to manage your accounts and transfers.")),
    role,
    field("Email", email).wrap,
    passwordField,
    message,
    submit);
  const brandStory = el("div", { class: "login-brand-story" },
    el("h2", { class: "login-brand-headline" }, "Your money, moving with confidence."),
    el("p", { class: "login-brand-message" }, "A clear, secure way to manage your accounts and transfers."),
    el("div", { class: "login-transfer-visual", role: "img", "aria-label": "Illustrative transfer from an everyday account ending in 2048 to a savings account ending in 9031, for 5,000 rupees." },
      el("div", { class: "login-account-card" },
        el("span", { class: "login-account-label" }, "From"),
        el("strong", { class: "login-account-name" }, "Everyday account"),
        el("span", { class: "login-account-number" }, "•••• 2048")),
      el("span", { class: "login-transfer-arrow", "aria-hidden": "true" }, "→"),
      el("div", { class: "login-account-card" },
        el("span", { class: "login-account-label" }, "To"),
        el("strong", { class: "login-account-name" }, "Savings account"),
        el("span", { class: "login-account-number" }, "•••• 9031")),
      el("span", { class: "login-transfer-amount" }, formatMoney("5000.00"), " transferred")));
  const brandPanel = el("section", { class: "login-brand-panel", "aria-label": "Bank Transfer System" },
    el("div", { class: "login-brand-content" },
      el("div", { class: "login-brand-lockup" },
        el("span", { class: "login-brand-mark", "aria-hidden": "true" }, "BT"),
        el("p", { class: "login-brand-name" }, "Bank Transfer System")),
      brandStory));
  const formPanel = el("section", { class: "login-form-panel", "aria-label": "Sign in" }, form);

  role.addEventListener("change", () => {
    email.value = "";
    email.placeholder = selectedRole() === "admin" ? "admin@localhost" : "you@example.com";
    message.textContent = "";
  });
  passwordToggle.addEventListener("click", () => {
    const showPassword = password.type === "password";
    password.type = showPassword ? "text" : "password";
    passwordToggle.setAttribute("aria-label", showPassword ? "Hide password" : "Show password");
    passwordToggle.classList.toggle("is-visible", showPassword);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    submit.setAttribute("aria-busy", "true");
    submit.classList.add("is-loading");
    submit.textContent = "Signing in…";
    message.textContent = "";
    try {
      await api.post("/auth/login", { role: selectedRole(), email: email.value, password: password.value });
      identity = await api.get("/auth/me");
      password.value = "";
      updateAuthUi();
      await navigate();
    } catch (err) {
      message.textContent = err.message;
    } finally {
      submit.disabled = false;
      submit.removeAttribute("aria-busy");
      submit.classList.remove("is-loading");
      submit.textContent = "Log in";
    }
  });
  clear(root).append(brandPanel, formPanel);
}

async function checkApi() {
  const box = document.getElementById("api-status");
  const text = document.getElementById("api-status-text");
  try {
    const health = await api.get("/health");
    if (!box || !text) return;
    box.classList.add("ok");
    text.textContent = health.database === "up" ? "API online" : "API up, database down";
  } catch (err) {
    if (!box || !text) return;
    box.classList.add("down");
    text.textContent = "API offline";
  }
}

window.addEventListener("hashchange", navigate);
logoutButton.addEventListener("click", async () => {
  try {
    await api.post("/auth/logout");
    identity = null;
    updateAuthUi();
    renderLogin(ADMIN_ROUTES.has(currentRoute()) ? "admin" : "customer");
  } catch (err) {
    toast(err.message, "error");
  }
});
window.addEventListener("auth-expired", () => {
  navigationToken += 1;
  identity = null;
  updateAuthUi();
  renderLogin(ADMIN_ROUTES.has(currentRoute()) ? "admin" : "customer");
});
window.addEventListener("unhandledrejection", (event) => {
  console.error(event.reason);
  toast("Unexpected error: " + (event.reason && event.reason.message ? event.reason.message : "see console"), "error");
});

checkApi();
api.get("/auth/me").then((current) => {
  identity = current;
  updateAuthUi();
  return navigate();
}).catch((err) => {
  if (err.status !== 401) {
    clear(root).append(errorCard(err.message));
    return;
  }
  identity = null;
  updateAuthUi();
  renderLogin(ADMIN_ROUTES.has(currentRoute()) ? "admin" : "customer");
});
