import { api } from "../api.js";
import {
  badge, barChart, clear, dataTable, dayAfterUtc, dayStartUtc, el, errorCard, field, formatDateTime, formatMoney, loadingBlock,
  pageHeader, selectEl, toast, withLoading,
} from "../ui.js";

export async function render(root, ctx) {
  // ---- most active accounts ----
  const limit = selectEl([5, 10, 20].map((n) => ({ value: n, label: `Top ${n}` })), 10);
  const activeBody = el("div");
  const activeCard = el("section", { class: "card" },
    el("div", { class: "page-header", style: { marginBottom: ".8rem" } },
      el("div", {}, el("h2", { style: { margin: 0 } }, "Most active accounts"), el("p", { class: "lead" }, "Successful transfers counted once for the sender and once for the receiver.")),
      field("Show", limit).wrap),
    activeBody);

  async function loadActive() {
    clear(activeBody).append(loadingBlock("Loading report…"));
    try {
      const rows = await api.get("/reports/most-active", { limit: limit.value });
      if (!ctx.isCurrent()) return;
      clear(activeBody).append(
        rows.length ? barChart({
          ariaLabel: "Transfers per account",
          series: [{ name: "Transfers" }],
          groups: rows.map((r) => ({ label: `${r.account_number} · ${r.full_name}`, values: [r.transfer_count], labels: [String(r.transfer_count)] })),
        }) : null,
        el("div", { style: { marginTop: "1rem" } }, dataTable([
          { header: "#", render: (r) => String(rows.indexOf(r) + 1) },
          { header: "Account", render: (r) => r.account_number },
          { header: "Customer", render: (r) => r.full_name },
          { header: "Transfers", align: "right", render: (r) => String(r.transfer_count) },
          { header: "Total moved", align: "right", render: (r) => formatMoney(r.total_amount) },
        ], rows, { empty: "No successful transfers yet.", caption: "Most active accounts" })));
    } catch (err) {
      if (ctx.isCurrent()) clear(activeBody).append(errorCard(err.message, loadActive));
    }
  }
  limit.addEventListener("change", loadActive);

  // ---- history by date range ----
  const from = el("input", { type: "date" });
  const to = el("input", { type: "date" });
  const rowsSel = selectEl([50, 100, 500, 1000].map((n) => ({ value: n, label: `${n} rows` })), 50);
  const order = selectEl([{ value: "desc", label: "Newest first" }, { value: "asc", label: "Oldest first" }], "desc");
  const search = el("button", { class: "btn primary", type: "submit" }, "Search");
  const historyBody = el("div", { "aria-live": "polite" });
  const historyForm = el("form", { novalidate: true },
    el("div", { class: "form-grid" },
      field("From date", from, "Inclusive (UTC), optional").wrap,
      field("To date", to, "Inclusive (UTC), optional").wrap,
      field("Limit", rowsSel).wrap,
      field("Order", order).wrap,
      el("div", { class: "field" }, el("span", { class: "hint", style: { visibility: "hidden" } }, "."), search)));
  const historyCard = el("section", { class: "card" }, el("h2", {}, "Transaction history"), historyForm, el("div", { style: { marginTop: "1rem" } }, historyBody));

  async function loadHistory() {
    if (from.value && to.value && from.value > to.value) return toast("The 'from' date is after the 'to' date.", "error");
    clear(historyBody).append(loadingBlock("Searching…"));
    try {
      const rows = await api.get("/transactions", { from: dayStartUtc(from.value), to: dayAfterUtc(to.value), limit: rowsSel.value, order: order.value });
      if (!ctx.isCurrent()) return;
      clear(historyBody).append(
        el("p", { class: "hint" }, `${rows.length} transaction${rows.length === 1 ? "" : "s"} shown`),
        dataTable([
          { header: "#", render: (t) => String(t.transaction_id) },
          { header: "Time", render: (t) => formatDateTime(t.created_at) },
          { header: "From", render: (t) => el("span", {}, t.sender_name, el("span", { class: "sub" }, t.sender_account_number)) },
          { header: "To", render: (t) => el("span", {}, t.receiver_name, el("span", { class: "sub" }, t.receiver_account_number)) },
          { header: "Status", render: (t) => el("span", {}, badge(t.status, t.status === "SUCCESS" ? "good" : "bad"), t.failure_reason ? el("span", { class: "sub" }, t.failure_reason) : null) },
          { header: "Amount", align: "right", render: (t) => formatMoney(t.amount) },
        ], rows, { empty: "No transactions in this range.", caption: "Transaction history" }));
    } catch (err) {
      if (ctx.isCurrent()) clear(historyBody).append(errorCard(err.message, loadHistory));
    }
  }
  historyForm.addEventListener("submit", (event) => { event.preventDefault(); withLoading(search, loadHistory); });

  root.append(pageHeader("Reports", "Which accounts are busiest, and the full transaction history."), activeCard, historyCard);
  await Promise.all([loadActive(), loadHistory()]);
}
