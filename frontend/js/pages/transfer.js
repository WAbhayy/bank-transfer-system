import { api, ApiError } from "../api.js";
import {
  addMoney, badge, clear, dataTable, el, field, formatMoney, isValidAmount, pageHeader, selectEl, signedMoney, subMoney, toCents, withLoading,
} from "../ui.js";

const MODE_HELP = {
  fixed: "Fixed mode checks funds and serializes transfers safely.",
  broken: "Intentionally unsafe; use it only in the concurrency demo.",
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
    value: a.account_id, label: `${a.account_number} · ${a.customer_name}`,
  }));
  const sender = selectEl(accountOptions(), accounts[0] && accounts[0].account_id);
  const receiver = isAdmin
    ? selectEl(accountOptions(), accounts[1] && accounts[1].account_id)
    : el("input", { type: "text", autocomplete: "off", placeholder: "ACC00000000", required: true, maxlength: 40 });
  const amount = el("input", { class: "transfer-amount", type: "text", inputmode: "decimal", autocomplete: "off", placeholder: "0.00", required: true });
  const submit = el("button", { class: "btn primary", type: "submit" }, "Send money");
  const modeHelp = el("p", { class: "hint mode-desc", id: "mode-help" }, MODE_HELP.fixed);
  const result = el("div", { class: "transfer-result", "aria-live": "polite" });
  const senderNowValue = el("strong", {});
  const senderAfterValue = el("strong", {}, "–");
  const receiverAfterValue = el("strong", {}, "–");
  const transferWarning = el("p", { class: "transfer-warning", role: "status", hidden: true });
  const summaryPanel = el("aside", { class: "card transfer-summary", "aria-label": "Transfer summary" },
    el("h2", {}, "Summary"),
    summaryRow("From-account balance now", senderNowValue),
    summaryRow("From-account balance after", senderAfterValue),
    isAdmin ? summaryRow("To-account balance after", receiverAfterValue) : null,
    transferWarning);

  const modeSeg = isAdmin ? el("fieldset", { class: "seg-wrap" },
    el("legend", {}, "Mode"),
    el("div", { class: "seg" }, ["fixed", "broken"].map((m) =>
      el("label", {}, el("input", { type: "radio", name: "mode", value: m, checked: m === "fixed" }), el("span", { class: `mode-${m}` }, m[0].toUpperCase() + m.slice(1))))),
    modeHelp) : null;
  const selectedMode = () => isAdmin ? modeSeg.querySelector("input[name=mode]:checked").value : "fixed";
  if (modeSeg) {
    modeSeg.addEventListener("change", () => {
      modeHelp.textContent = MODE_HELP[selectedMode()];
      modeHelp.classList.toggle("mode-warning", selectedMode() === "broken");
    });
  }

  const amountField = field("Amount", amount, `Up to 2 decimals, e.g. ${formatMoney("2500.00")}`);
  const amountInputWrap = el("div", { class: "amount-input-wrap" },
    el("span", { class: "currency-prefix", "aria-hidden": "true" }, "₹"));
  amountField.wrap.replaceChild(amountInputWrap, amount);
  amountInputWrap.append(amount);
  const form = el("form", { class: "card transfer-form", novalidate: true },
    el("h2", {}, "Send money"),
    result,
    el("div", { class: "form-grid" },
      field("From account", sender).wrap,
      field(isAdmin ? "To account" : "Recipient account number", receiver,
        isAdmin ? "" : "Recipient account details are not shown.").wrap,
      amountField.wrap),
    modeSeg ? el("div", { class: "transfer-mode" }, modeSeg) : null,
    el("div", { class: "transfer-actions" }, submit));

  root.append(pageHeader("New Transfer", "Move money between two accounts and see both balances afterwards."),
    el("div", { class: "transfer-layout" }, form, summaryPanel));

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

  function updateSummary() {
    const fromAccount = accounts.find((item) => String(item.account_id) === String(sender.value));
    const toAccount = isAdmin ? accounts.find((item) => String(item.account_id) === String(receiver.value)) : null;
    senderNowValue.textContent = fromAccount ? formatMoney(fromAccount.balance) : "–";
    senderAfterValue.textContent = "–";
    if (toAccount) receiverAfterValue.textContent = "–";
    transferWarning.textContent = "";
    transferWarning.hidden = true;
    if (!fromAccount) return;
    if (isAdmin && toAccount && String(fromAccount.account_id) === String(toAccount.account_id)) {
      transferWarning.textContent = "Choose two different accounts to preview the balance changes.";
      transferWarning.hidden = false;
      return;
    }
    if (!isValidAmount(amount.value.trim())) return;

    const transferCents = toCents(amount.value.trim());
    const availableCents = toCents(fromAccount.balance);
    if (transferCents > availableCents) {
      senderAfterValue.textContent = "Insufficient balance";
      transferWarning.textContent = `Amount exceeds the available balance of ${formatMoney(fromAccount.balance)}.`;
      transferWarning.hidden = false;
      return;
    }

    senderAfterValue.textContent = formatMoney(subMoney(fromAccount.balance, amount.value.trim()));
    if (toAccount) receiverAfterValue.textContent = formatMoney(addMoney(toAccount.balance, amount.value.trim()));
  }

  sender.addEventListener("change", updateSummary);
  receiver.addEventListener("change", updateSummary);
  amount.addEventListener("input", updateSummary);
  updateSummary();

  function showError(err, mode) {
    const logged = err instanceof ApiError && err.body && err.body.error && err.body.error.transaction_id;
    const nextStep = logged
      ? `The failed attempt was recorded as transaction #${logged}. Balances were not changed.`
      : err instanceof ApiError && err.status < 500
        ? "The transfer was rejected. Check the recipient and available balance, then correct the details."
        : "The outcome could not be confirmed. Check the statement before retrying to avoid a duplicate transfer.";
    clear(result).append(el("div", { class: "inline-message inline-error", role: "alert" },
      el("strong", {}, err instanceof Error ? err.message : "The transfer could not be completed."),
      el("p", {}, nextStep),
      el("small", { class: "hint" }, `Mode: ${mode}`)));
  }

  function showValidationError(message) {
    clear(result).append(el("div", { class: "inline-message inline-error", role: "alert" },
      el("strong", {}, message),
      el("p", {}, "Correct the transfer details and try again.")));
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const mode = selectedMode();
    const text = amount.value.trim();
    const recipient = receiver.value.trim();
    if (isAdmin && sender.value === receiver.value) return showValidationError("Choose two different accounts.");
    if (!isAdmin && !recipient) return showValidationError("Enter a recipient account number.");
    if (!isValidAmount(text)) return showValidationError("Enter an amount greater than zero with at most 2 decimals.");

    const before = new Map(accounts.map((a) => [a.account_id, a.balance]));
    await withLoading(submit, async () => {
      try {
        const request = { sender_id: Number(sender.value), amount: text, mode };
        if (isAdmin) request.receiver_id = Number(receiver.value);
        else request.receiver_account_number = recipient;
        const r = await api.post("/transfers", request);
        let refreshError = null;
        try {
          accounts = await api.get("/accounts");
        } catch (err) {
          refreshError = err;
          const updatedBalances = new Map([r.sender, ...(r.receiver ? [r.receiver] : [])]
            .map((account) => [String(account.account_id), account.balance]));
          accounts = accounts.map((account) => {
            const balance = updatedBalances.get(String(account.account_id));
            return balance === undefined ? account : { ...account, balance };
          });
        }
        refreshOptions();
        updateSummary();
        if (!ctx.isCurrent()) return;
        const rows = [r.sender, ...(r.receiver ? [r.receiver] : [])].map((a, i) => ({
          role: i === 0 ? "Sender" : "Receiver", acc: a, before: before.get(a.account_id), after: a.balance,
        }));
        clear(result).append(el("div", { class: "transfer-result-content" },
          el("div", { class: "inline-message inline-success", role: "status" },
            el("strong", {}, `Transfer of ${formatMoney(r.amount)} sent.`),
            el("p", {}, `New balance ${formatMoney(r.sender.balance)}.`),
            refreshError ? el("p", {}, `The transfer succeeded, but account balances could not be refreshed: ${refreshError.message}. Reload before starting another transfer.`) : null,
            r.transaction_id ? badge(`Transaction #${r.transaction_id}`, "neutral") : badge("No history row (broken mode)", "warn")),
          !isAdmin ? el("p", { class: "hint" },
            "Recipient account: ",
            el("span", { class: "account-number" }, recipient),
            ". Recipient balance and personal details are private.") : null,
          dataTable([
            { header: "", render: (x) => x.role },
            { header: "Account", render: (x) => el("span", { class: "account-number" }, x.acc.account_number) },
            { header: "Before", align: "right", render: (x) => formatMoney(x.before) },
            { header: "After", align: "right", render: (x) => formatMoney(x.after) },
            { header: "Change", align: "right", render: (x) => {
              const d = subMoney(x.after, x.before);
              return el("span", { class: d.startsWith("-") ? "money-neg" : "money-pos" }, signedMoney(d));
            } },
          ], rows)));
        amount.value = "";
        updateSummary();
      } catch (err) {
        showError(err, mode);
      }
    });
  });
}

function summaryRow(label, value) {
  return el("div", { class: "transfer-summary-row" }, el("span", {}, label), value);
}
