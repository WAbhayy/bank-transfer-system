import { api } from "../api.js";
import { clear, el, errorCard, field, formatMoney, pageHeader, withLoading } from "../ui.js";

export async function render(root, ctx) {
  if (ctx.identity.role !== "admin") {
    root.append(errorCard("Administrator login required."));
    return;
  }

  const fullName = el("input", { type: "text", required: true, maxlength: 200 });
  const email = el("input", { type: "email", required: true, maxlength: 254 });
  const phone = el("input", { type: "tel", maxlength: 40 });
  const accountNumber = el("input", { class: "account-number", type: "text", required: true, maxlength: 40 });
  const openingBalance = el("input", { class: "opening-balance-input", type: "number", min: "0", step: "0.01", required: true, value: "0.00" });
  const submit = el("button", { class: "btn primary", type: "submit" }, "Create customer and account");
  const result = el("div", { class: "onboarding-result", "aria-live": "polite" });
  const form = el("form", { class: "card onboarding-form form-one-column", novalidate: true },
    result,
    el("section", { class: "onboarding-section" },
      el("h2", {}, "Customer details"),
      el("div", { class: "form-grid" },
        field("Full name", fullName).wrap,
        field("Email", email).wrap,
        field("Phone", phone, "Optional").wrap)),
    el("section", { class: "onboarding-section" },
      el("h2", {}, "Opening account"),
      el("div", { class: "form-grid" },
        field("Account number", accountNumber).wrap,
        field("Opening balance", openingBalance).wrap)),
    el("p", { class: "hint" }, "The new customer will use the configured shared customer password."),
    submit);

  root.append(pageHeader("Add customer", "Create a customer and their first account atomically."), form);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    withLoading(submit, async () => {
      try {
        const created = await api.post("/admin/customers", {
          customer: {
            full_name: fullName.value,
            email: email.value,
            phone: phone.value || null,
          },
          account: {
            account_number: accountNumber.value,
            initial_balance: openingBalance.value,
          },
        });
        if (!ctx.isCurrent()) return;
        form.reset();
        openingBalance.value = "0.00";
        clear(result).append(el("div", { class: "inline-message inline-success", role: "status" },
          el("strong", {}, "Customer and account created. Next, share the configured customer password with them."),
          el("p", {}, `${created.customer.full_name} (${created.customer.email})`),
          el("p", {}, "Account ", el("span", { class: "account-number" }, created.account.account_number),
            ` · opening balance ${formatMoney(created.account.balance)}`)));
      } catch (err) {
        if (ctx.isCurrent()) clear(result).append(el("div", { class: "inline-message inline-error", role: "alert" },
          el("strong", {}, "Customer creation could not be confirmed."),
          el("p", {}, err.message),
          el("p", {}, "Check the customer list before retrying to avoid creating a duplicate.")));
      }
    });
  });
}
