import { api } from "../api.js";
import {
  badge, barChart, clear, dataTable, dayAfterUtc, dayStartUtc, el, errorCard, field, formatDateTime, formatMoney, loadingBlock, pageHeader,
  selectEl, sumMoney, withLoading,
} from "../ui.js";

const MAX_ROWS = 500;
const MAX_CHART_DAYS = 14;

export async function render(root, ctx) {
  const accounts = await api.get("/accounts");
  if (!ctx.isCurrent()) return;
  if (!accounts.length) {
    root.append(pageHeader("Statements", "Every debit and credit of one account, from that account's point of view."),
      el("div", { class: "card" }, "No accounts are available for this login."));
    return;
  }

  const account = selectEl(accounts.map((a) => ({ value: a.account_id, label: `${a.account_number} · ${a.customer_name}` })), accounts[0] && accounts[0].account_id);
  const from = el("input", { type: "date" });
  const to = el("input", { type: "date" });
  const show = el("button", { class: "btn primary", type: "submit" }, "Show statement");
  const output = el("div", { class: "statement-output", "aria-live": "polite" });
  const message = el("div", { class: "statement-message", "aria-live": "polite" });

  const form = el("form", { class: "card statement-filters form-one-column", novalidate: true },
    message,
    el("div", { class: "form-grid" },
      field("Account", account).wrap,
      field("From date", from, "Optional, inclusive (UTC)").wrap,
      field("To date", to, "Optional, inclusive (UTC)").wrap),
    el("div", { class: "statement-actions" }, show));

  root.append(pageHeader("Statements", "Every debit and credit of one account, from that account's point of view."), form, output);

  async function load() {
    if (from.value && to.value && from.value > to.value) {
      clear(output);
      clear(message).append(el("div", { class: "inline-message inline-error", role: "alert" },
        el("strong", {}, "The from date is after the to date."),
        el("p", {}, "Choose a from date that is on or before the to date.")));
      return;
    }
    clear(message);
    clear(output).append(loadingBlock("Loading statement…"));
    try {
      const data = await api.get(`/accounts/${account.value}/statement`, { from: dayStartUtc(from.value), to: dayAfterUtc(to.value) });
      if (ctx.isCurrent()) draw(data);
    } catch (err) {
      if (ctx.isCurrent()) {
        clear(output);
        clear(message).append(el("div", { class: "inline-message inline-error", role: "alert" },
          el("strong", {}, "The statement could not be loaded."),
          el("p", {}, err.message),
          el("button", { class: "btn btn-secondary", type: "button", onclick: load }, "Try again")));
      }
    }
  }

  function draw(data) {
    const entries = data.entries;
    const done = entries.filter((e) => e.status === "SUCCESS");
    const debits = sumMoney(done.filter((e) => e.direction === "DEBIT").map((e) => e.amount));
    const credits = sumMoney(done.filter((e) => e.direction === "CREDIT").map((e) => e.amount));
    const shown = entries.slice(-MAX_ROWS); // newest rows if the list is huge (bulk data)

    clear(output).append(
      el("div", { class: "grid cols-4 statement-summary" },
        stat("Account", `${data.account.account_number}`, data.account.customer_name),
        stat("Current balance", formatMoney(data.account.balance)),
        stat("Money out (successful)", formatMoney(debits)),
        stat("Money in (successful)", formatMoney(credits))),
      el("section", { class: "card statement-chart" },
        el("h2", {}, "Account activity"),
        activityChart(data.account.account_number, done)),
      el("div", { class: "card statement-transactions" },
        el("h2", {}, `Transactions (${entries.length})`),
        entries.length > MAX_ROWS ? el("p", { class: "notice" }, `Showing the newest ${MAX_ROWS} of ${entries.length} rows. Narrow the date range to see others.`) : null,
        dataTable([
          { header: "Time", render: (e) => formatDateTime(e.created_at) },
          { header: "Type", render: (e) => badge(e.direction, e.direction === "DEBIT" ? "warn" : "primary") },
          { header: "Counterparty", render: (e) => el("span", {}, e.counterparty_name, el("span", { class: "sub account-number" }, e.counterparty_account_number)) },
          { header: "Status", render: (e) => el("span", {}, badge(e.status, e.status === "SUCCESS" ? "good" : "bad"), e.failure_reason ? el("span", { class: "sub" }, e.failure_reason) : null) },
          { header: "Amount", align: "right", render: (e) => el("span", {
            class: e.status === "FAILED" ? "money-error" : e.direction === "DEBIT" ? "money-debit" : "money-credit",
          }, (e.direction === "DEBIT" ? "−" : "+") + formatMoney(e.amount)) },
        ], shown, { empty: "No transactions for this account in this range.", caption: "Account statement" })));
  }

  function activityChart(accountNumber, successfulEntries) {
    const dailyTotals = new Map();
    successfulEntries.forEach((entry) => {
        const date = new Date(entry.created_at).toISOString().slice(0, 10);
        if (!dailyTotals.has(date)) dailyTotals.set(date, { credits: [], debits: [] });
        dailyTotals.get(date)[entry.direction === "CREDIT" ? "credits" : "debits"].push(entry.amount);
    });

    const days = [...dailyTotals.entries()].sort(([a], [b]) => a.localeCompare(b));
    if (!days.length) return el("div", { class: "empty" }, "No successful transactions to graph for this account in this range.");

    const shownDays = days.slice(-MAX_CHART_DAYS);
    return el("div", {},
        el("p", { class: "hint" },
          "Daily successful transfers for ",
          el("span", { class: "account-number" }, accountNumber),
          ".",
          days.length > MAX_CHART_DAYS ? ` Showing the latest ${MAX_CHART_DAYS} dates with activity; adjust the date range to explore other dates.` : ""),
        barChart({
          ariaLabel: `Daily successful money in and money out for account ${accountNumber}`,
          series: [{ name: "Money in" }, { name: "Money out" }],
          groups: shownDays.map(([date, totals]) => {
            const moneyIn = sumMoney(totals.credits);
            const moneyOut = sumMoney(totals.debits);
            return {
              label: date,
              values: [Number(moneyIn), Number(moneyOut)],
              labels: [formatMoney(moneyIn), formatMoney(moneyOut)],
            };
          }),
        }));
  }

  const stat = (label, value, sub) => el("div", { class: "stat" }, el("div", { class: "label" }, label), el("div", { class: "value" }, value), sub ? el("div", { class: "hint" }, sub) : null);

  form.addEventListener("submit", (event) => { event.preventDefault(); withLoading(show, load); });
  await load();
}
