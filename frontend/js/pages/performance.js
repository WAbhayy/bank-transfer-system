// Query performance: seed bulk data, drop/create the created_at index, compare EXPLAIN ANALYZE runs.
import { api } from "../api.js";
import {
  badge, barChart, clear, dataTable, el, field, formatMoney, formatMs, loadingBlock, pageHeader, setBusy, toast,
} from "../ui.js";

// Runs accumulate while the page is open (kept at module level so they survive navigation).
const runs = [];
let status = { indexExists: null, tableRows: null };

export async function render(root, ctx) {
  const seed = el("button", { class: "btn", type: "button" }, "Seed bulk data");
  const drop = el("button", { class: "btn danger", type: "button" }, "Drop index");
  const create = el("button", { class: "btn", type: "button" }, "Create index");
  const run = el("button", { class: "btn primary", type: "button" }, "Run search");
  const replace = el("input", { type: "checkbox", id: "replace-bulk" });
  const from = el("input", { type: "date" });
  const to = el("input", { type: "date" });
  const clearRuns = el("button", { class: "btn", type: "button" }, "Clear runs");

  const statusBox = el("div", { class: "row", "aria-live": "polite" });
  const message = el("p", { class: "hint", "aria-live": "polite" });
  const lastRun = el("div");
  const compare = el("div");

  const actions = el("section", { class: "card" },
    statusBox,
    el("div", { class: "row", style: { marginTop: "1rem" } }, seed, drop, create, run),
    el("label", { class: "checkbox hint", for: "replace-bulk", style: { marginTop: ".8rem" } }, replace, "Replace existing bulk rows when seeding"),
    el("div", { class: "form-grid", style: { marginTop: ".8rem", maxWidth: "520px" } },
      field("Search from (optional)", from, "Default: 2025-06-15").wrap,
      field("Search to (optional)", to, "Default: 2025-06-16, one day").wrap),
    message);

  root.append(
    pageHeader("Query Performance", "Seed 200,000 transactions, then compare the same date-range search with and without the index on created_at."),
    actions, lastRun, compare);

  const allButtons = [seed, drop, create, run];
  const busy = async (button, task) => {
    allButtons.forEach((b) => (b.disabled = true));
    button.classList.add("is-loading");
    try { await task(); }
    catch (err) { toast(err.message, "error"); message.textContent = err.message; }
    finally { button.classList.remove("is-loading"); allButtons.forEach((b) => (b.disabled = false)); }
  };

  const searchQuery = () => ({
    from: from.value ? `${from.value}T00:00:00Z` : "",
    to: to.value ? `${to.value}T00:00:00Z` : "",
  });

  function drawStatus() {
    clear(statusBox).append(
      el("strong", {}, "idx_transactions_created_at:"),
      status.indexExists === null ? badge("unknown", "neutral") : badge(status.indexExists ? "EXISTS" : "MISSING", status.indexExists ? "good" : "warn"),
      el("span", { class: "muted" }, status.tableRows === null ? "" : `${status.tableRows.toLocaleString("en-US")} rows in transactions`));
  }

  async function refreshStatus() {
    const r = await api.get("/perf/search", searchQuery()); // status only, not recorded as a run
    status = { indexExists: r.index_exists, tableRows: r.table_rows };
    drawStatus();
    return r;
  }

  function record(r) {
    runs.push({ n: runs.length + 1, at: new Date(), ...r });
    drawRuns(r);
  }

  function drawRuns(latest) {
    clear(lastRun);
    if (latest) {
      lastRun.append(el("section", { class: "card" },
        el("h2", {}, "Latest run"),
        el("div", { class: "kpis" },
          kpi("Execution time", formatMs(latest.execution_time_ms), latest.used_index ? "good" : "bad"),
          kpi("Planning time", formatMs(latest.planning_time_ms)),
          kpi("Scan type", latest.scan_type, latest.used_index ? "good" : "bad"),
          kpi("Index exists", latest.index_exists ? "Yes" : "No", latest.index_exists ? "good" : ""),
          kpi("Rows returned", `${latest.rows_returned.toLocaleString("en-US")}`, "", `${latest.selectivity_pct}% of ${latest.table_rows.toLocaleString("en-US")}`)),
        latest.note ? el("p", { class: "notice", style: { marginTop: "1rem" } }, latest.note) : null,
        el("details", { class: "threads", style: { marginTop: "1rem" }, open: true }, el("summary", {}, "Query plan (EXPLAIN ANALYZE, BUFFERS)"), el("pre", { class: "plan" }, latest.plan_text))));
    }
    drawComparison();
  }

  function drawComparison() {
    clear(compare);
    if (!runs.length) {
      compare.append(el("section", { class: "card" }, el("h2", {}, "Before / after comparison"),
        el("div", { class: "empty" }, "Run a search with the index dropped, then again with it created. Every run is added here.")));
      return;
    }
    const lastSeq = [...runs].reverse().find((r) => !r.used_index);
    const lastIdx = [...runs].reverse().find((r) => r.used_index);
    const speedup = lastSeq && lastIdx
      ? el("div", { class: "card speedup" },
          el("div", { class: "x" }, `${(lastSeq.execution_time_ms / lastIdx.execution_time_ms).toFixed(lastSeq.execution_time_ms / lastIdx.execution_time_ms >= 10 ? 0 : 1)}× faster`),
          el("div", { class: "muted" }, `${lastIdx.scan_type} (${formatMs(lastIdx.execution_time_ms)}) vs ${lastSeq.scan_type} (${formatMs(lastSeq.execution_time_ms)}), latest runs`))
      : null;

    compare.append(
      speedup,
      el("section", { class: "card" },
        el("div", { class: "page-header", style: { marginBottom: ".8rem" } }, el("h2", { style: { margin: 0 } }, "Before / after comparison"), clearRuns),
        dataTable([
          { header: "Run", render: (r) => `#${r.n}` },
          { header: "Index", render: (r) => badge(r.index_exists ? "present" : "missing", r.index_exists ? "good" : "warn") },
          { header: "Scan type", render: (r) => badge(r.scan_type, r.used_index ? "good" : "bad") },
          { header: "Rows", align: "right", render: (r) => r.rows_returned.toLocaleString("en-US") },
          { header: "Execution", align: "right", render: (r) => formatMs(r.execution_time_ms) },
          { header: "Planning", align: "right", render: (r) => formatMs(r.planning_time_ms) },
          { header: "Range", render: (r) => `${r.from.slice(0, 10)} → ${r.to.slice(0, 10)}` },
        ], runs, { caption: "Search runs" }),
        el("div", { style: { marginTop: "1.2rem" } },
          el("h3", {}, "Execution time per run"),
          barChart({
            ariaLabel: "Execution time per run",
            series: [{ name: "Time" }],
            groups: runs.map((r) => ({ label: `Run #${r.n}: ${r.scan_type}`, values: [r.execution_time_ms], labels: [formatMs(r.execution_time_ms)], tones: [r.used_index ? "good" : "bad"] })),
          }))));
  }

  const kpi = (label, value, tone = "", sub = "") =>
    el("div", { class: `kpi ${tone}`.trim() }, el("div", { class: "k" }, label), el("div", { class: "v" }, value), sub ? el("div", { class: "s" }, sub) : null);

  // ---- actions ----
  seed.addEventListener("click", () => busy(seed, async () => {
    message.textContent = "Inserting rows… this takes a few seconds.";
    const r = await api.post("/perf/seed-bulk", { rows: 200000, replace: replace.checked });
    message.textContent = r.message;
    toast(r.already_seeded ? "Bulk data already present, nothing inserted." : `Inserted ${r.inserted_rows.toLocaleString("en-US")} rows in ${formatMs(r.duration_ms)}.`, r.already_seeded ? "info" : "success");
    await refreshStatus();
  }));
  drop.addEventListener("click", () => busy(drop, async () => {
    const r = await api.post("/perf/index/drop");
    message.textContent = r.changed ? `Index dropped in ${formatMs(r.duration_ms)}.` : "The index was already missing.";
    toast(message.textContent, "success");
    await refreshStatus();
  }));
  create.addEventListener("click", () => busy(create, async () => {
    const r = await api.post("/perf/index/create");
    message.textContent = r.changed ? `Index created in ${formatMs(r.duration_ms)}.` : "The index already exists.";
    toast(message.textContent, "success");
    await refreshStatus();
  }));
  run.addEventListener("click", () => busy(run, async () => {
    if (from.value && to.value && from.value >= to.value) { toast("'From' must be before 'to'.", "error"); return; }
    const r = await api.get("/perf/search", searchQuery());
    status = { indexExists: r.index_exists, tableRows: r.table_rows };
    drawStatus();
    record(r);
    message.textContent = `${r.scan_type}: ${formatMs(r.execution_time_ms)} for ${r.rows_returned} rows.`;
  }));
  clearRuns.addEventListener("click", () => { runs.length = 0; drawRuns(null); });

  drawStatus();
  drawRuns(runs.length ? runs[runs.length - 1] : null);
  try { await refreshStatus(); } catch (err) { message.textContent = err.message; }
}
