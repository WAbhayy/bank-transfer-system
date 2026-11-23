# Decisions (Phase 3: concurrency)

## Three transfer modes
| Mode | Mutex | Stored procedure (row locks) | Result |
|---|---|---|---|
| `broken` | no | no (plain SELECT, delayed UPDATEs) | lost updates, intentionally |
| `fixed` | yes (`locks.py`) | yes | correct |
| `db_only` | **bypassed** | yes | correct |

`db_only` is the viva answer to "what if the mutex is bypassed?": `transfer_money()` does
`SELECT ... FOR UPDATE` on both rows (lower `account_id` first), so the database alone
serialises conflicting transfers. The mutex is an extra application layer, not the only defence.
`db_only` exists in the simulation only; `POST /api/transfers` accepts `fixed` and `broken`.

## Mutex (`locks.py`)
- One `threading.Lock` per `account_id` in a dict; a global guard lock protects creation.
- Both accounts are locked in ascending id order, released in `finally`. A single global order
  makes a circular wait (A->B vs B->A) impossible, so no deadlock.
- A 30 s acquire timeout (`LOCK_TIMEOUT_S`) turns a stuck holder into a clean 503.
- The commit happens inside the critical section (the DB connection block exits before the
  mutex is released), so the next thread sees the committed balance.
- In-process only: uvicorn runs with `--workers 1`. Several workers would each have their own
  locks; the DB row locks would still keep balances correct.

## Broken mode (`transfer_broken.py`)
- Reads sender and receiver balances with plain SELECTs, sleeps `BROKEN_DELAY_MS`, then writes
  absolute values computed from the stale read, as two autocommit UPDATEs.
- Writes **no** `transactions` rows. The debit trigger needs context that only
  `transfer_money()` sets, so the UPDATEs are silent no-ops for logging (no trigger errors, no
  bogus rows). Side effect: broken transfers are absent from statements. That is part of the bug.
- Autocommit is switched on per pooled connection and switched back off in `finally`, so other
  requests never inherit it.
- Default delay stays at **50 ms**. Measured: discrepancy in 40/40 runs with 2, 5 and 10
  threads, so no tuning was needed.

## Simulation
- Threads are released together by a `threading.Barrier`; connections are taken after the
  barrier so the barrier cannot deadlock against pool exhaustion.
- **Expected balances** = an ideal sequential run of the planned transfers (only those that can
  logically succeed). **Actual** = database after the run. Any difference is a lost update.
- `same_account_contention`: account 1 (hot, 10000.00) sends to account 2 every time.
- `random_mix`: random pairs, but planned debits per account never exceed its starting balance,
  so every planned transfer can succeed in any order and the expected result is deterministic.
  Slots with no capacity left are reported as `transfers_skipped`.
- `integrity_ok` requires: total money conserved, hot account == initial - successful debits
  + credits (as reported by the threads), zero per-account discrepancy, and success count equal
  to the expected count.
- In pure contention all broken threads read the same stale values, so they write identical
  values and the **total** can stay equal while the **per-account** balances are wrong
  (hot ends at 9940.00 instead of 9500.00, account 2 mirrors it). `random_mix` shows the total
  drifting too (money created or destroyed): 39 of 40 measured runs. This is why the check is
  per account and not only on the total.
- One simulation or reset at a time (non-blocking lock, 409 otherwise): two at once would make
  "expected" meaningless.
- Bounds: 1-50 threads, 1-20 transfers per thread, at most 500 transfers in total, amount
  0.01-10000.00 with 2 decimals. The pool allows 40 connections (up to 50 threads simply queue).

## Reset
`POST /api/simulation/reset` restores the 8 seed balances and deletes every transaction with
`transaction_id` 1000 to 999,999,999 (seed history is ids 1-6; Phase 4 bulk rows start at
1,000,000,000 and are kept). This also removes transfers made through the API, since they
share that id range. Balances of accounts created later are untouched.
`SEED_BALANCES` in `services/simulation.py` mirrors `db/04_seed.sql`; keep them in sync.

## Tests that carry the proof (`tests/test_concurrency.py`)
- (a) broken: 5 runs of 10 threads; at least one run must show a discrepancy. Measured 40/40,
  so the "at least one" assertion has a very large margin.
- (b)/(c) fixed and db_only: 5 runs each, both scenarios, zero discrepancy every time.
  Also stress-tested separately at 50 threads x 10 transfers, 30 runs per scenario, 0 failures.
- (d) insufficient funds under contention: exactly 3 of 10 transfers of 3000.00 succeed from a
  10000.00 account, 7 FAILED rows are logged, hot balance 1000.00. Single-transfer case is in
  `test_transfers.py`.
- (e) total money conserved in every correct mode and scenario.
- The suite was run 5 times in a row: 39 passed each time.

# Decisions (Phase 4: index demo)

## Endpoints (`routers/perf.py`, logic in `services/perf.py`)
`POST /api/perf/seed-bulk`, `POST /api/perf/index/drop`, `POST /api/perf/index/create`,
`GET /api/perf/search?from=&to=`.

## Bulk seed: guarded and idempotent
- Default 200,000 rows (allowed 10,000 to 1,000,000), one `INSERT ... SELECT ... generate_series`
  with bound parameters, then `ANALYZE transactions` so the planner sees real statistics.
- **Guard:** if bulk rows already exist the call inserts nothing and answers
  `already_seeded: true`. Repeated calls cannot grow the table. `replace: true` deletes the bulk
  rows and inserts a fresh set (new size, or with the index dropped). A non-blocking lock turns
  two simultaneous bulk operations into a 409 instead of an id collision.
- **Valid data:** sender and receiver are picked at random from existing `account_id`s, never
  equal (the table's CHECK would reject that). Amounts 1.00 to 1000.00, 5% FAILED with
  "Insufficient funds", the rest SUCCESS.
- **Timestamps:** spread over calendar 2025, in chronological order with jitter (`g - random()`
  is strictly increasing). Chronological insertion matches a real system and gives the
  created_at column the high physical correlation a real ledger has.
- **Balances are not touched.** These rows are a planner fixture, like `db/06_index_demo.sql`,
  so the money invariants of Phase 3 are unaffected. The ledger no longer reconciles with
  balances for these rows, on purpose.

## How bulk rows coexist with the simulation reset
- Marker: a reserved id range. Bulk rows get explicit ids from **1,000,000,000** upward
  (`OVERRIDING SYSTEM VALUE`). The identity sequence starts at 1000 and cannot realistically
  reach that, so no schema change or extra column is needed.
- `POST /api/simulation/reset` now deletes only ids 1000 to 999,999,999. Seed history (below
  1000) and bulk rows (1e9 and up) both survive. Verified: reset deleted 0 rows and the table
  still held 200,006.
- The pytest fixture (`conftest.py`) is stricter on purpose: it deletes everything with
  id >= 1000, **including bulk rows**, so the other tests see the pristine seed. Running pytest
  therefore wipes a demo dataset you seeded by hand. Seed again afterwards.
- Side effects to know about: with bulk rows present, `GET /api/transactions` (oldest first) lists
  2025 rows first (use `order=desc` or a date range), account statements and the most-active
  report include them, and `db/06_index_demo.sql` rows (sequence ids) are still removed by reset.

## Search and the default date range
- Query: the plain date-range filter on `transactions` (no joins, no ORDER BY), run as
  `EXPLAIN (ANALYZE, BUFFERS)`. No join means the plan has exactly one scan node on
  `transactions`, easy to read and to classify. `rows_returned` is the root node's actual rows.
- Plan text is parsed (execution time, planning time, scan nodes, rows). Scan type is
  `Seq Scan`, `Index Scan`, `Index Only Scan` or `Bitmap Index Scan`.
- **Default range: one day, 2025-06-15 to 2025-06-16** = 548 of 200,006 rows = **0.27%**. A
  B-tree index only wins when the range touches a small share of the table. At a few percent
  and above the planner correctly prefers a sequential scan because reading the heap in order
  beats many random page visits. 0.27% is far below that point, so with the index present the
  planner picks it on its own; nothing is forced. Widen `from`/`to` to watch the plan flip
  back to `Seq Scan` (the response `note` says so when the index exists but is not used).
- Fairness: parallel workers are disabled for the EXPLAIN transaction (`SET LOCAL`) so the
  plan is one clean node and row counts are exact; this does not influence index choice. One
  warm-up execution is discarded so both modes are measured with a warm cache.
- EXPLAIN is a utility statement and cannot take server-side bind parameters, so the search
  uses psycopg's client-side binding (`ClientCursor`), which escapes the values.
- Index creation runs `ANALYZE` afterwards so statistics are current.

## Measured results (200,006 rows, local PostgreSQL 16, one-day window, 548 rows)
| | Plan | Execution time | Buffers |
|---|---|---|---|
| Index dropped | Seq Scan, 199,458 rows removed by filter | 30.1 ms | 17,944 pages |
| Index present | Index Scan using idx_transactions_created_at | 0.18 ms | 10 pages |

About 165x faster here (timings vary per machine; tests assert on scan type only).
Index build took 290 ms.

## Insert-speed trade-off: measured honestly
Every index must be updated on every INSERT (B-tree entries, extra WAL), which is why bulk loads
are normally done with indexes dropped and rebuilt afterwards. In this demo the effect is **not
visible**: 200,000 rows took 4.7 s both with and without `idx_transactions_created_at`. The
reason is the data: rows arrive in time order, so the new index entries always land on the
right-most leaf page (the cheapest B-tree case, no mid-tree page splits), and the primary key
and the two account indexes dominate the cost. Random-order timestamps, or many more indexes,
would show the cost. The trade-off is documented in `db/06_index_demo.sql`, in the endpoint
docstrings, and reported per call (`index_exists_during_insert`, `duration_ms`).

## Tests (`tests/test_perf.py`)
Seed (size, validity, guard, replace, bounds), full drop/create cycle with scan-type assertions
and identical row counts in both plans, reset coexistence, and search validation. No raw timing
assertions. The suite was run 4 times in a row after the final change: 43 passed each time.

# Decisions (Phase 5: frontend)

## Stack and structure
Plain HTML, CSS and vanilla JS ES modules. No React, no Node, no npm, no build step, no CDN, no
fonts or libraries from the network (a test enforces it). The backend serves the folder.
- `index.html` (shell: nav, `<main id="app">`, toast stack), `css/style.css`.
- `js/app.js`: hash router (`#/dashboard`, `#/transfer`, `#/demo`, `#/statements`, `#/reports`,
  `#/performance`). Unknown or empty hash is replaced by `#/dashboard`. Pages load with dynamic
  `import()`; a late response from a page the user already left is ignored (navigation token).
- `js/api.js`: relative `/api` URLs, JSON in and out, every failure becomes an `ApiError` with a
  readable message (validation details are joined into the text; network failure says the
  server is unreachable). The parsed error body is kept so the transfer page can show the id of
  the logged FAILED row.
- `js/ui.js`: `el()` builder, toasts, loading helpers, money helpers, tables, bar chart.
- `js/pages/*.js`: one module per page, each exports `render(root, ctx)`.

## Safety rules the code follows
- **No unsafe HTML.** API text only enters the page through `el()`, which uses text nodes and
  `setAttribute`. The JS contains no `innerHTML`, `insertAdjacentHTML` or `document.write`
  (a test greps for them). Checked with a customer named `<img src=x onerror=alert(1)>`: it is
  shown as literal text and no `<img>` element appears.
- **Money is a string end to end.** The API sends strings; the UI adds, subtracts and compares in
  integer cents with `BigInt` and formats with thousands separators for display only. Numbers
  are used in exactly one place: the width of bars in charts.
- **Dates are UTC.** The UI sends explicit `...T00:00:00Z` bounds and prints times as UTC. The
  "to" date in the UI is inclusive and is sent as the next midnight, because the API's `to` is
  exclusive.

## Concurrency demo page (the centerpiece)
- Controls: mode (Broken / Fixed / DB only, each with a one-line description), threads (1-50),
  transfers per thread (1-20), amount, scenario, live "N transfers in total (limit 500)". Inputs
  are validated in the browser with the same bounds as the API before any request is sent.
- Buttons: **Run**, **Run Both** (reset, broken, reset, fixed, then side by side) and a
  prominent red **Reset**. All controls are disabled while a run is active and a status panel
  with a spinner shows the current step.
- Each result card: PASS/FAIL badge, discrepancy (red when not zero, green when zero), money
  before to after, successes against expected, rejected count, duration, expected vs actual vs
  start table, a bar chart, per-thread results, and a plain-language caption.
- **Zoomed bars.** On a real scale a 450 gap on a 45,000 balance is a 1% sliver nobody can see.
  Each account therefore gets its own axis (smallest bar 20% wide, largest 100%; equal values
  are equal bars) and the chart says so in a caption. Exact figures always sit next to the bars.
- Captions are generated from the result, not canned: for broken they name the account and the
  size of the gap, and mention money created or destroyed when the total changed; for fixed
  and db_only they explain the lock mechanism; a broken run with no collision says that it got
  lucky; a failing fixed or db_only run is labelled unexpected.

## Other pages
- Dashboard: customers, accounts, total money, per-customer totals, "hot account" badge on id 1.
- New Transfer: fixed/broken toggle, before/after balances from the response, and for a failure
  the error plus the id of the FAILED history row (or "nothing was changed").
- Statements: account and date range, totals of successful money in and out. With bulk data an
  account can have tens of thousands of rows, so the table shows the newest 500 and says so.
- Reports: most-active table with bar chart, history search with limit and order (newest first
  by default so bulk data does not bury recent rows).
- Query Performance: Seed bulk data, Drop index, Create index, Run search. Index status chip is
  refreshed after every action with a silent search that is not recorded as a run. Runs
  accumulate in a comparison table with a speed-up banner and a time bar chart.

## Backend touch-ups made during this phase
1. **MIME types.** `main.py` pins `.js`, `.mjs` and `.css`. On Windows Python reads MIME types
   from the registry, which can map `.js` to `text/plain`, and browsers then refuse module
   scripts. `/` serves `index.html`, and a refresh on `/#/demo` works because the hash never
   reaches the server.
2. **Timezone-less timestamps.** `from`/`to` on statements and history were read in the database
   session time zone, while the perf search read them as UTC. All three now use `timeutil.as_utc`
   (naive means UTC). Nothing else about the API shape changed; every existing test still passes.
3. **Known gap, not changed:** `GET /api/accounts/{id}/statement` has no `limit`, so with 200,000
   bulk rows a hot account returns a very large JSON body. The UI mitigates by showing the
   newest 500 rows and suggesting a date range. A server-side limit would change an API contract
   that earlier phases and tests rely on, so it is left for a deliberate decision.

## Docker
Docker was removed from the project earlier, so there is no `docker compose up --build`. The app is
started with `uvicorn app.main:app --port 8000 --workers 1` from `backend/`.

## Verification
- `tests/test_frontend.py` (16 tests): every static file is served with the right content type,
  `/` is the shell, `/api` and `/docs` still win over the static mount, every relative module
  import resolves, nothing loads from the network, no unsafe HTML sinks, nav links match routes.
- A headless run outside the repo: jsdom (a DOM implementation, not a browser) loaded the real
  `app.js` and page modules and drove all six pages against the live API: 34 of 34 checks passed,
  including Run Both (broken FAIL, fixed PASS), disabled buttons during runs, validation toasts,
  the seed/drop/create/search cycle with Seq Scan then Index Scan, the XSS probe and zero console
  errors. This proves behaviour and DOM output. It does **not** prove layout, colours,
  responsiveness or animation, which need a look in a real browser.
- Full backend suite: 59 passed, three runs in a row.
