-- MANUAL script. scripts/init_db.py does NOT run it.
-- It inserts 200000 synthetic transactions so a date-range plan can be
-- compared with and without idx_transactions_created_at.
--
-- Run (from the repo root, after the database is initialised):
--   psql -h localhost -U bank -d bank -v ON_ERROR_STOP=1 -f db/06_index_demo.sql
--
-- These rows are inserted directly. They are a planner fixture, not live
-- transfers, so the debit trigger is not involved. Their transaction_ids
-- come from the sequence (1000 and above), so a later reset that deletes
-- transaction_id >= 1000 will remove them. Seed rows (id < 1000, dates near
-- "now") are outside the 2024 window deleted below.
--
-- Insert-speed trade-off: every INSERT must also update idx_transactions_created_at
-- (split index pages, extra WAL). A one-off load is faster if that index is
-- dropped first and created once after the load. The running system keeps the
-- index, because statements and history searches filter on created_at and
-- would otherwise scan the whole table.
--
-- Trade-off in one line: an index buys faster reads (date-range statements and
-- searches) and pays for it on every write, so more indexes = slower INSERTs,
-- more WAL and more disk. Measure it by running this file once as written
-- (index dropped during the load) and once with the DROP INDEX line removed.
--
-- The same demo is available over HTTP: POST /api/perf/seed-bulk,
-- POST /api/perf/index/drop, POST /api/perf/index/create, GET /api/perf/search.
-- Those rows use ids >= 1000000000 and SURVIVE POST /api/simulation/reset.
-- The rows inserted by THIS manual script use sequence ids (>= 1000), so a
-- simulation reset removes them.

DROP INDEX IF EXISTS idx_transactions_created_at;

-- Re-runnable: remove only the previous synthetic window.
DELETE FROM transactions
WHERE transaction_id >= 1000
  AND created_at >= TIMESTAMPTZ '2024-01-01 00:00:00+00'
  AND created_at <  TIMESTAMPTZ '2024-01-10 00:00:00+00';

DO $$
DECLARE
    v_start TIMESTAMPTZ;
    v_count BIGINT;
    v_ms    NUMERIC;
BEGIN
    v_start := clock_timestamp();

    INSERT INTO transactions (
        sender_account_id,
        receiver_account_id,
        amount,
        status,
        failure_reason,
        created_at
    )
    SELECT
        CASE WHEN g % 2 = 0 THEN 1 ELSE 2 END,
        CASE WHEN g % 2 = 0 THEN 2 ELSE 1 END,
        1.00,
        'SUCCESS',
        NULL,
        TIMESTAMPTZ '2024-01-01 00:00:00+00' + (g * INTERVAL '1 second')
    FROM generate_series(1, 200000) AS g;

    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_ms := round(extract(epoch FROM (clock_timestamp() - v_start)) * 1000);

    RAISE NOTICE 'Inserted % rows with idx_transactions_created_at DROPPED in % ms', v_count, v_ms;
END
$$;

ANALYZE transactions;

-- Without the index the planner has to read the heap for this range.
EXPLAIN (ANALYZE, BUFFERS)
SELECT count(*)
FROM transactions
WHERE created_at >= TIMESTAMPTZ '2024-01-01 00:00:00+00'
  AND created_at <  TIMESTAMPTZ '2024-01-01 00:05:00+00';

CREATE INDEX idx_transactions_created_at ON transactions (created_at);

ANALYZE transactions;

-- With the index the same five-minute window (300 of 200000 rows) should be
-- an index scan or bitmap index scan instead of a sequential scan.
EXPLAIN (ANALYZE, BUFFERS)
SELECT count(*)
FROM transactions
WHERE created_at >= TIMESTAMPTZ '2024-01-01 00:00:00+00'
  AND created_at <  TIMESTAMPTZ '2024-01-01 00:05:00+00';
