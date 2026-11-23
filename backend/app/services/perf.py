"""Index demo: bulk data, drop/create idx_transactions_created_at, EXPLAIN ANALYZE search.

Bulk rows are a planner fixture, like db/06_index_demo.sql: they are inserted
directly, balances are NOT touched, and they live in a reserved id range
(transaction_id >= BULK_ID_START) so simulation reset can leave them alone.
"""
from __future__ import annotations

import re
import threading
import time
from datetime import datetime, timezone
from decimal import Decimal

import psycopg

from ..db import get_connection
from ..errors import ApiError

INDEX_NAME = "idx_transactions_created_at"

# Bulk rows get explicit ids from this base. The identity sequence starts at
# 1000 and would need a billion inserts to reach it, so the ranges never meet.
BULK_ID_START = 1_000_000_000

# Bulk timestamps cover calendar year 2025 (seed rows are near "now").
BULK_START = datetime(2025, 1, 1, tzinfo=timezone.utc)
BULK_END = datetime(2026, 1, 1, tzinfo=timezone.utc)

# Default search window: one day in the middle of that year.
DEMO_FROM = datetime(2025, 6, 15, tzinfo=timezone.utc)
DEMO_TO = datetime(2025, 6, 16, tzinfo=timezone.utc)

SEARCH_SQL = (
    "SELECT transaction_id, created_at, sender_account_id, receiver_account_id, amount, status "
    "FROM transactions WHERE created_at >= %(from_ts)s AND created_at < %(to_ts)s"
)

# One bulk operation at a time: two parallel seeds would both see "empty" and collide on ids.
_busy = threading.Lock()

_BULK_INSERT_SQL = """
WITH ids AS (
    SELECT array_agg(account_id ORDER BY account_id) AS a, count(*)::int AS n FROM accounts
), gen AS (
    SELECT g, ids.a AS a, ids.n AS n,
           floor(random() * ids.n)::int       AS si,
           floor(random() * (ids.n - 1))::int AS off,
           random() AS r_status, random() AS r_amount, random() AS r_time
    FROM ids, generate_series(1, %(rows)s::int) AS g
)
INSERT INTO transactions (transaction_id, sender_account_id, receiver_account_id,
                          amount, status, failure_reason, created_at)
OVERRIDING SYSTEM VALUE
SELECT %(base)s::bigint + g,
       a[si + 1],                          -- random sender
       a[((si + 1 + off) %% n) + 1],        -- random receiver, never the sender
       round((1 + r_amount * 999)::numeric, 2),
       CASE WHEN r_status < 0.05 THEN 'FAILED' ELSE 'SUCCESS' END,
       CASE WHEN r_status < 0.05 THEN 'Insufficient funds' END,
       -- g - r_time lies in (g-1, g]: strictly increasing, so rows are in
       -- chronological order like a real system, with sub-spacing jitter.
       %(start)s::timestamptz
         + (%(end)s::timestamptz - %(start)s::timestamptz) * ((g - r_time) / %(rows)s::float8)
FROM gen
"""


def index_exists(conn: psycopg.Connection) -> bool:
    row = conn.execute(
        "SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() "
        "AND tablename = 'transactions' AND indexname = %s",
        (INDEX_NAME,),
    ).fetchone()
    return row is not None


def _acquire() -> None:
    if not _busy.acquire(blocking=False):
        raise ApiError(409, "perf_busy", "Another perf operation is still running")


# ---- bulk seed -------------------------------------------------------------
def seed_bulk(rows: int, replace: bool) -> dict:
    _acquire()
    try:
        started = time.perf_counter()
        with get_connection() as conn:
            existing = conn.execute(
                "SELECT count(*) AS c FROM transactions WHERE transaction_id >= %s", (BULK_ID_START,)
            ).fetchone()["c"]
            had_index = index_exists(conn)

            if existing > 0 and not replace:
                return {
                    "requested_rows": rows, "inserted_rows": 0, "bulk_rows_total": existing,
                    "already_seeded": True, "replaced": False,
                    "index_exists_during_insert": had_index,
                    "duration_ms": round((time.perf_counter() - started) * 1000, 1),
                    "message": (
                        f"{existing} bulk rows already present; nothing inserted. "
                        "Send replace=true to delete them and insert a fresh set."
                    ),
                }

            accounts = conn.execute("SELECT count(*) AS c FROM accounts").fetchone()["c"]
            if accounts < 2:
                raise ApiError(422, "not_enough_accounts", "At least two accounts are needed")

            if existing > 0:
                conn.execute("DELETE FROM transactions WHERE transaction_id >= %s", (BULK_ID_START,))

            insert_started = time.perf_counter()
            inserted = conn.execute(
                _BULK_INSERT_SQL,
                {"rows": rows, "base": BULK_ID_START, "start": BULK_START, "end": BULK_END},
            ).rowcount
            insert_ms = round((time.perf_counter() - insert_started) * 1000, 1)
            conn.execute("ANALYZE transactions")  # planner needs fresh statistics
        return {
            "requested_rows": rows, "inserted_rows": inserted, "bulk_rows_total": inserted,
            "already_seeded": False, "replaced": existing > 0,
            "index_exists_during_insert": had_index,
            "duration_ms": insert_ms,
            "message": (
                f"Inserted {inserted} rows in {insert_ms} ms with "
                f"{INDEX_NAME} {'PRESENT' if had_index else 'ABSENT'}."
            ),
        }
    finally:
        _busy.release()


# ---- index drop / create ---------------------------------------------------
def drop_index() -> dict:
    _acquire()
    try:
        started = time.perf_counter()
        with get_connection() as conn:
            existed = index_exists(conn)
            conn.execute(f"DROP INDEX IF EXISTS {INDEX_NAME}")
            exists = index_exists(conn)
        return _index_result("drop", existed, exists, started)
    finally:
        _busy.release()


def create_index() -> dict:
    _acquire()
    try:
        started = time.perf_counter()
        with get_connection() as conn:
            existed = index_exists(conn)
            conn.execute(f"CREATE INDEX IF NOT EXISTS {INDEX_NAME} ON transactions (created_at)")
            conn.execute("ANALYZE transactions")
            exists = index_exists(conn)
        return _index_result("create", existed, exists, started)
    finally:
        _busy.release()


def _index_result(action: str, before: bool, after: bool, started: float) -> dict:
    return {
        "action": action,
        "index_name": INDEX_NAME,
        "index_existed_before": before,
        "index_exists": after,
        "changed": before != after,
        "duration_ms": round((time.perf_counter() - started) * 1000, 1),
    }


# ---- search under EXPLAIN (ANALYZE, BUFFERS) ---------------------------------
_RE_EXEC = re.compile(r"Execution Time: ([\d.]+) ms")
_RE_PLAN = re.compile(r"Planning Time: ([\d.]+) ms")
_RE_ROOT_ROWS = re.compile(r"\(actual time=[\d.]+\.\.[\d.]+ rows=([\d.]+) loops=(\d+)\)")
_RE_SEQ = re.compile(r"^\s*(?:->\s+)?((?:Parallel )?Seq Scan) on (\S+)")
_RE_IDX = re.compile(r"^\s*(?:->\s+)?(Index Only Scan|Index Scan)(?: Backward)? using (\S+) on (\S+)")
_RE_BIDX = re.compile(r"^\s*(?:->\s+)?(Bitmap Index Scan) on (\S+)")
_RE_BHEAP = re.compile(r"^\s*(?:->\s+)?(Bitmap Heap Scan) on (\S+)")


def _scan_nodes(plan_lines: list[str]) -> list[dict]:
    nodes = []
    for line in plan_lines:
        if m := _RE_SEQ.match(line):
            nodes.append({"node": m.group(1), "relation": m.group(2), "index": None})
        elif m := _RE_IDX.match(line):
            nodes.append({"node": m.group(1), "relation": m.group(3), "index": m.group(2)})
        elif m := _RE_BIDX.match(line):
            nodes.append({"node": m.group(1), "relation": "transactions", "index": m.group(2)})
        elif m := _RE_BHEAP.match(line):
            nodes.append({"node": m.group(1), "relation": m.group(2), "index": None})
    return nodes


def _scan_type(nodes: list[dict]) -> str:
    kinds = {n["node"] for n in nodes}
    for label in ("Bitmap Index Scan", "Index Only Scan", "Index Scan"):
        if label in kinds:
            return label
    if kinds & {"Seq Scan", "Parallel Seq Scan"}:
        return "Seq Scan"
    return "Other"


def explain_search(from_ts: datetime, to_ts: datetime) -> dict:
    with get_connection() as conn:
        exists = index_exists(conn)
        table_rows = conn.execute("SELECT count(*) AS c FROM transactions").fetchone()["c"]

        # Parallel workers are switched off for this transaction only. That keeps
        # the plan a single readable node ("Seq Scan", not "Gather / Parallel Seq
        # Scan") and the row counts exact. It does not steer index vs seq scan.
        conn.execute("SET LOCAL max_parallel_workers_per_gather = 0")

        # EXPLAIN is a utility statement and cannot take server-side bind
        # parameters, so values are bound client-side (escaped by psycopg).
        with psycopg.ClientCursor(conn) as cur:
            params = {"from_ts": from_ts, "to_ts": to_ts}
            explain_sql = "EXPLAIN (ANALYZE, BUFFERS) " + SEARCH_SQL
            cur.execute(explain_sql, params)  # warm-up run, discarded: same cache state for both modes
            cur.execute(explain_sql, params)
            plan_lines = [r["QUERY PLAN"] for r in cur.fetchall()]
            rendered_query = cur.mogrify(SEARCH_SQL, params)

    plan_text = "\n".join(plan_lines)
    nodes = _scan_nodes(plan_lines)
    scan_type = _scan_type(nodes)

    exec_m, plan_m = _RE_EXEC.search(plan_text), _RE_PLAN.search(plan_text)
    root = _RE_ROOT_ROWS.search(plan_lines[0])
    if exec_m is None or root is None:
        raise ApiError(500, "plan_parse_error", "Could not read the query plan")
    rows_returned = int(float(root.group(1))) * int(root.group(2))

    note = None
    if table_rows < 10_000:
        note = "The table is small, so Postgres will usually pick a sequential scan. Run POST /api/perf/seed-bulk first."
    elif exists and scan_type == "Seq Scan":
        pct = rows_returned / table_rows * 100
        note = f"The index exists but the planner chose a sequential scan: the range matches {pct:.1f}% of the table."

    return {
        "from_": from_ts,
        "to": to_ts,
        "query": rendered_query,
        "index_exists": exists,
        "index_name": INDEX_NAME,
        "table_rows": table_rows,
        "rows_returned": rows_returned,
        "selectivity_pct": round(Decimal(rows_returned * 100) / Decimal(table_rows), 3) if table_rows else Decimal(0),
        "scan_type": scan_type,
        "used_index": scan_type != "Seq Scan",
        "scan_nodes": nodes,
        "execution_time_ms": float(exec_m.group(1)),
        "planning_time_ms": float(plan_m.group(1)) if plan_m else None,
        "plan_text": plan_text,
        "note": note,
    }
