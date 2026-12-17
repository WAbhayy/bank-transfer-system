import { api, ApiError } from "../api.js";
import {
  badge, clear, dataTable, el, field, formatMoney, isValidAmount, pageHeader, selectEl, signedMoney, subMoney, toast, withLoading,
} from "../ui.js";

const MODE_HELP = {
  fixed: "Safe: per-account locks plus the stored procedure (row locks, funds check, history row).",
  broken: "Intentionally buggy demo: no locking, no history row. Safe for a single transfer, wrong under load.",
};

export async function render(root, ctx) {
  const isAdmin = ctx.identity.role === "admin";
  let accounts = await api.get("/accounts");
  if (!ctx.isCurrent()) return;
  if (!accounts.length) {
    root.append(pageHeader("New Transfer", "Move money between two accounts and see both balances afterwards."),
      el("div", { class: "card" }, "No accounts are available for this login."));
    return;
  }

  const accountOptions = () => accounts.map((a) => ({
    value: a.account_id, label: `${a.account_number} · ${a.customer_name} · ${formatMoney(a.balance)}`,
  }));
  const sender = selectEl(accountOptions(), accounts[0] && accounts[0].account_id);
  const receiver = isAdmin
    ? selectEl(accountOptions(), accounts[1] && accounts[1].account_id)
    : el("input", { type: "text", autocomplete: "off", placeholder: "ACC00000000", required: true, maxlength: 40 });
  const amount = el("input", { class: "transfer-amount", type: "text", inputmode: "decimal", autocomplete: "off", placeholder: "0.00", required: true });
  const submit = el("button", { class: "btn primary", type: "submit" }, "Send money");
  const modeHelp = el("p", { class: "hint", id: "mode-help" }, MODE_HELP.fixed);
  const result = el("div", { class: "transfer-result", "aria-live": "polite" });
  const availableBalanceValue = el("strong", {}, formatMoney(accounts[0].balance));
  const availableBalance = el("div", { class: "transfer-available", "aria-live": "polite" },
    el("span", { class: "transfer-available-label" }, "Available balance"),
    availableBalanceValue);

  const modeSeg = isAdmin ? el("fieldset", { class: "seg-wrap" },
    el("legend", {}, "Mode"),
    el("div", { class: "seg" }, ["fixed", "broken"].map((m) =>
      el("label", {}, el("input", { type: "radio", name: "mode", value: m, checked: m === "fixed" }), el("span", { class: `mode-${m}` }, m[0].toUpperCase() + m.slice(1))))),
    modeHelp) : null;
  if (modeSeg) modeSeg.addEventListener("change", () => { modeHelp.textContent = MODE_HELP[selectedMode()]; });
  const selectedMode = () => isAdmin ? modeSeg.querySelector("input[name=mode]:checked").value : "fixed";

  const form = el("form", { class: "card transfer-form", novalidate: true },
    el("h2", {}, "Send money"),
    el("div", { class: "form-grid" },
      field("From account", sender).wrap,
      field(isAdmin ? "To account" : "Recipient account number", receiver,
        isAdmin ? "" : "Recipient account details are not shown.").wrap,
      field("Amount", amount, "Up to 2 decimals, e.g. 2500.00").wrap),
    availableBalance,
    modeSeg ? el("div", { style: { marginTop: "1rem" } }, modeSeg) : null,
    el("div", { class: "row", style: { marginTop: "1.1rem" } }, submit));

  root.append(pageHeader("New Transfer", "Move money between two accounts and see both balances afterwards."), form, result);

  function refreshOptions() {
    const keepS = sender.value;
    clear(sender);
    accountOptions().forEach((o) => sender.append(el("option", { value: o.value }, o.label)));
    sender.value = keepS;
    if (isAdmin) {
      const keepR = receiver.value;
      clear(receiver);
      accountOptions().forEach((o) => receiver.append(el("option", { value: o.value }, o.label)));
      receiver.value = keepR;
    }
  }

  function updateAvailableBalance() {
    const account = accounts.find((item) => String(item.account_id) === String(sender.value));
    if (account) availableBalanceValue.textContent = formatMoney(account.balance);
  }

  sender.addEventListener("change", updateAvailableBalance);

  function showError(err, mode) {
    const logged = err instanceof ApiError && err.body && err.body.error && err.body.error.transaction_id;
    clear(result).append(el("div", { class: "card error-card", role: "alert" },
      el("div", { class: "result-line" }, badge("FAILED", "bad"), el("strong", {}, err.message)),
      el("p", { class: "muted" }, logged
        ? `The failed attempt was recorded as transaction #${logged}. Balances were not changed.`
        : "Nothing was changed."),
      el("small", { class: "hint" }, `Mode: ${mode}`)));
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const mode = selectedMode();
    const text = amount.value.trim();
    const recipient = receiver.value.trim();
    if (isAdmin && sender.value === receiver.value) return toast("Choose two different accounts.", "error");
    if (!isAdmin && !recipient) return toast("Enter a recipient account number.", "error");
    if (!isValidAmount(text)) return toast("Enter an amount greater than zero with at most 2 decimals.", "error");

    const before = new Map(accounts.map((a) => [a.account_id, a.balance]));
    await withLoading(submit, async () => {
      try {
        const request = { sender_id: Number(sender.value), amount: text, mode };
        if (isAdmin) request.receiver_id = Number(receiver.value);
        else request.receiver_account_number = recipient;
        const r = await api.post("/transfers", request);
        accounts = await api.get("/accounts");
        refreshOptions();
        updateAvailableBalance();
        if (!ctx.isCurrent()) return;
        const rows = [r.sender, ...(r.receiver ? [r.receiver] : [])].map((a, i) => ({
          role: i === 0 ? "Sender" : "Receiver", acc: a, before: before.get(a.account_id), after: a.balance,
        }));
        clear(result).append(el("div", { class: "card" },
          el("div", { class: "result-line" }, badge("SUCCESS", "good"),
            el("strong", {}, `${formatMoney(r.amount)} sent`),
            r.transaction_id ? badge(`transaction #${r.transaction_id}`, "primary") : badge("no history row (broken mode)", "warn")),
          !isAdmin ? el("p", { class: "hint" }, `Recipient account: ${recipient}. Recipient balance and personal details are private.`) : null,
          dataTable([
            { header: "", render: (x) => x.role },
            { header: "Account", render: (x) => x.acc.account_number },
            { header: "Before", align: "right", render: (x) => formatMoney(x.before) },
            { header: "After", align: "right", render: (x) => formatMoney(x.after) },
            { header: "Change", align: "right", render: (x) => {
              const d = subMoney(x.after, x.before);
              return el("span", { class: d.startsWith("-") ? "money-neg" : "money-pos" }, signedMoney(d));
            } },
          ], rows)));
        toast("Transfer completed", "success");
        amount.value = "";
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        showError(err, mode);
        toast(err.message, "error");
      }
    });
  });
}
