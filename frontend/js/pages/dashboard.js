import { api } from "../api.js";
import { clear, dataTable, el, errorCard, formatMoney, loadingBlock, pageHeader, sumMoney, withLoading } from "../ui.js";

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

    const summary = el("section", { class: "dashboard-summary", "aria-label": isCustomer ? "Your total balance" : "System summary" },
      el("div", { class: "summary-total" },
        el("span", { class: "summary-label" }, isCustomer ? "Your total balance" : "Total money in system"),
        el("strong", { class: "summary-amount" }, formatMoney(total))),
      !isCustomer
        ? el("div", { class: "summary-counts" },
          summaryMetric("Customers", String(customers.length)),
          summaryMetric("Accounts", String(accounts.length)))
        : null);

    let customerSection;
    if (isCustomer) {
      const customer = customers[0];
      const customerAccounts = customer ? accounts.filter((account) => account.customer_id === customer.customer_id) : [];
      customerSection = customer
        ? el("section", { class: "customer-section", "aria-label": "Your accounts" },
          el("div", { class: "customer-profile" },
            el("h2", {}, customer.full_name),
            el("p", {}, [customer.email, customer.phone].filter(Boolean).join(" · "))),
          dataTable([
            { header: "Account", render: (account) => el("span", { class: "account-number" }, account.account_number) },
            { header: "Balance", align: "right", render: (account) => formatMoney(account.balance) },
          ], customerAccounts, { empty: "No accounts yet.", caption: "Your accounts and balances" }))
        : el("div", { class: "card" }, "No customer record is available.");
    } else {
      const section = el("section", { class: "customer-section", "aria-label": "Customer accounts" },
        el("h2", {}, "Customer accounts"));
      if (!customers.length) {
        section.append(el("div", { class: "customer-empty" }, "No customers yet."));
      } else {
        const search = el("input", {
          type: "search",
          class: "customer-search",
          placeholder: "Name, email, phone or account number",
          "aria-label": "Search customers",
          autocomplete: "off",
        });
        const showAllButton = el("button", { class: "btn btn-secondary", type: "button", "aria-expanded": "false" }, "Show all customers");
        const status = el("p", { class: "hint customer-results-status", "aria-live": "polite" });
        const results = el("div", { class: "customer-results" });
        let showAll = false;

        function updateCustomerList() {
          const query = search.value.trim().toLocaleLowerCase();
          const matches = customers.filter((customer) => {
            const accountsForCustomer = byCustomer.get(customer.customer_id) || [];
            const searchable = [
              customer.full_name,
              customer.email,
              customer.phone,
              ...accountsForCustomer.map((account) => account.account_number),
            ];
            return searchable.some((value) => String(value || "").toLocaleLowerCase().includes(query));
          });
          const visibleCustomers = query ? matches : showAll ? customers : [];
          const customerGroups = visibleCustomers.map((customer) => {
            const customerAccounts = byCustomer.get(customer.customer_id) || [];
            const contactDetails = [customer.email, customer.phone].filter(Boolean).join(" · ");
            return el("section", { class: "customer-group" },
              el("header", { class: "customer-group-header" },
                el("div", { class: "customer-group-identity" },
                  el("h3", {}, customer.full_name),
                  el("p", {}, contactDetails || "No contact details on file.")),
                el("span", { class: "customer-group-count" },
                  `${customerAccounts.length} account${customerAccounts.length === 1 ? "" : "s"}`)),
              customerAccounts.length
                ? dataTable([
                  { header: "Account", render: (account) => el("span", { class: "account-number" }, account.account_number) },
                  { header: "Balance", align: "right", render: (account) => formatMoney(account.balance) },
                ], customerAccounts, { caption: `Accounts for ${customer.full_name}` })
                : el("p", { class: "customer-group-empty" }, "No accounts linked to this customer."));
          });

          clear(results);
          if (!query && !showAll) {
            results.append(el("div", { class: "customer-empty" }, "Customer details are hidden. Search or show all customers."));
          } else if (!customerGroups.length) {
            results.append(el("div", { class: "customer-empty" }, "No customers match your search."));
          } else {
            results.append(el("div", { class: "customer-groups" }, customerGroups));
          }

          status.textContent = query
            ? matches.length
              ? `Showing ${matches.length} matching customer${matches.length === 1 ? "" : "s"}.`
              : ""
            : showAll
              ? `Showing all ${customers.length} customers.`
              : "";
          showAllButton.textContent = showAll ? "Show fewer customers" : "Show all customers";
          showAllButton.setAttribute("aria-expanded", String(showAll));
        }

        search.addEventListener("input", updateCustomerList);
        showAllButton.addEventListener("click", () => {
          showAll = !showAll;
          search.value = "";
          updateCustomerList();
        });
        section.append(el("div", { class: "customer-controls" }, search, showAllButton), status, results);
        updateCustomerList();
      }
      customerSection = section;
    }

    clear(body).append(summary, customerSection);
  }

  refresh.addEventListener("click", () => withLoading(refresh, load));
  await load();
}

function summaryMetric(label, value) {
  return el("div", { class: "summary-metric" },
    el("span", { class: "summary-label" }, label),
    el("strong", {}, value));
}
