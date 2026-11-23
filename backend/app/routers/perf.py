from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Body, Query

from ..errors import ApiError
from ..schemas import PerfIndexResult, PerfSearchResult, PerfSeedRequest, PerfSeedResult
from ..timeutil import as_utc
from ..services import perf

router = APIRouter(prefix="/perf", tags=["perf"])


@router.post("/seed-bulk", response_model=PerfSeedResult)
def seed_bulk(body: PerfSeedRequest = Body(default_factory=PerfSeedRequest)):
    """Insert `rows` (default 200,000) synthetic transactions with generate_series.

    Guarded and idempotent: if bulk rows already exist nothing is inserted
    (`already_seeded: true`). Send `replace: true` to delete them and insert a
    fresh set, e.g. with a different size or with the index dropped.

    Rows use ids >= 1,000,000,000 and timestamps spread over 2025, so
    /api/simulation/reset keeps them. Account balances are not touched.

    Insert-speed trade-off: every index must be updated on every INSERT
    (B-tree page splits, extra WAL), so a load with idx_transactions_created_at
    present is slower than one without it. `index_exists_during_insert` and
    `duration_ms` in the response let you measure that.
    """
    return perf.seed_bulk(body.rows, body.replace)


@router.post("/index/drop", response_model=PerfIndexResult)
def drop_index():
    """Drop idx_transactions_created_at. Date-range searches then need a Seq Scan.
    Dropping speeds up bulk inserts and slows down every date-range read."""
    return perf.drop_index()


@router.post("/index/create", response_model=PerfIndexResult)
def create_index():
    """Create idx_transactions_created_at on transactions(created_at), then ANALYZE.

    The index makes narrow date-range searches fast, but every later INSERT
    has to maintain it (insert-speed trade-off). `duration_ms` is the build time."""
    return perf.create_index()


@router.get("/search", response_model=PerfSearchResult, response_model_by_alias=True)
def search(
    from_ts: datetime | None = Query(default=None, alias="from", description="Inclusive. Default 2025-06-15"),
    to_ts: datetime | None = Query(default=None, alias="to", description="Exclusive. Default 2025-06-16"),
):
    """Run the date-range search under EXPLAIN (ANALYZE, BUFFERS) and summarise the plan.

    Defaults to one day (2025-06-15) of the bulk data: about 0.27% of the table,
    selective enough for Postgres to pick the index when it exists. One warm-up
    execution is discarded so both modes are timed with a warm cache. Naive
    timestamps are read as UTC.
    """
    start = as_utc(from_ts) or perf.DEMO_FROM
    end = as_utc(to_ts) or perf.DEMO_TO
    if start > end:
        raise ApiError(422, "validation_error", "'from' must not be after 'to'")
    return perf.explain_search(start, end)
