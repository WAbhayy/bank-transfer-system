import { api } from "../api.js";
import { badge, clear, el, errorCard, formatMoney, loadingBlock, pageHeader, sumMoney, withLoading } from "../ui.js";

export async function render(root, ctx) {
  const isCustomer = ctx.identity.role === "customer";
  const body = el("div", { class: "dashboard-content" });
  const refresh = el("button", { class: "btn", type: "button" }, "Refresh");
  root.append(pageHeader(
    "Dashboard",
    isCustomer ? "Your accounts and current balances." : "Customers, their accounts and the money held in the system.",
    refresh,
  ), body);

  async function load() {
    clear(body).append(loadingBlock("Loading accounts…"));
    try {
      const [customers, accounts] = await Promise.all([api.get("/customers"), api.get("/accounts")]);
      if (!ctx.isCurrent()) return;
      draw(customers, accounts);
    } catch (err) {
      if (ctx.isCurrent()) clear(body).append(errorCard(err.message, load));
    }
  }

  function draw(customers, accounts) {
    const total = sumMoney(accounts.map((a) => a.balance));
    const byCustomer = new Map(customers.map((c) => [c.customer_id, []]));
    accounts.forEach((a) => (byCustomer.get(a.customer_id) || []).push(a));

    clear(body).append(
      el("section", { class: "balance-card", "aria-label": isCustomer ? "Available balance" : "Total money in system" },
        el("div", { class: "balance-card-label" }, isCustomer ? "Available balance" : "Total money in system"),
        el("div", { class: "balance-card-amount" }, formatMoney(total)),
        el("div", { class: "balance-card-caption" }, isCustomer ? "Across your accounts" : "Across all customer accounts")),
      el("div", { class: "dashboard-stats grid cols-2" },
        metricCard(isCustomer ? "Customer record" : "Customers", String(customers.length)),
        metricCard(isCustomer ? "Your accounts" : "Accounts", String(accounts.length))),
      customers.length
        ? el("section", { class: "customer-section", "aria-label": isCustomer ? "Your customer and account details" : "Customer and account details" },
          el("h2", {}, isCustomer ? "Your accounts" : "Customer accounts"),
          el("div", { class: "customer-grid grid cols-2" }, customers.map((c) => customerCard(c, byCustomer.get(c.customer_id)))))
        : el("div", { class: "card" }, "No customers yet."),
    );
  }

  function customerCard(customer, accts) {
    return el("section", { class: "card customer-card" },
      el("header", { class: "customer-heading" },
        el("div", {},
          el("h3", {}, customer.full_name),
          el("div", { class: "customer-meta" }, [customer.email, customer.phone].filter(Boolean).join(" · ")))),
      el("div", { class: "account-list" },
        accts.length
          ? accts.map((account) => el("div", { class: "account-row" },
            el("div", { class: "account-details" },
              el("span", { class: "account-label" }, "Account"),
              el("span", { class: "account-number" }, account.account_number),
              account.account_id === 1 ? badge("Hot account", "warn") : null),
            el("div", { class: "account-balance" },
              el("span", { class: "account-label" }, "Balance"),
              el("span", { class: "account-amount" }, formatMoney(account.balance)))))
          : el("div", { class: "empty" }, "No accounts.")),
      el("div", { class: "customer-total" }, el("span", {}, "Customer total"), el("span", {}, formatMoney(sumMoney(accts.map((a) => a.balance))))));
  }

  refresh.addEventListener("click", () => withLoading(refresh, load));
  await load();
}

function metricCard(label, value) {
  return el("div", { class: "dashboard-metric" },
    el("div", { class: "dashboard-metric-label" }, label),
    el("div", { class: "dashboard-metric-value" }, value));
}
