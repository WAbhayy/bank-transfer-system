# Bank Transfer System

Postgres + FastAPI, run locally.

## Setup

1. Install PostgreSQL 15 or newer and Python 3.11+.
2. Create the role and database (once):
   ```
   psql -U postgres -c "CREATE ROLE bank LOGIN PASSWORD 'bank'" -c "CREATE DATABASE bank OWNER bank"
   ```
3. `cp .env.example .env` (edit if your Postgres differs).
4. Install dependencies: `pip install -r backend/requirements.txt`
5. Create schema and seed data: `python scripts/init_db.py` (`--reset` rebuilds it).

## Run

```
cd backend
uvicorn app.main:app --port 8000 --workers 1
```

Single worker on purpose: the in-process account locks do not span workers.

- App (UI): http://localhost:8000/
- API docs: http://localhost:8000/docs
- Health: http://localhost:8000/api/health

## Tests

Tests use the real database and restore the seed state before each test.

```
cd backend
pytest
```

`db/06_index_demo.sql` (200k-row index demo) is manual:
`psql -h localhost -U bank -d bank -v ON_ERROR_STOP=1 -f db/06_index_demo.sql`

## Concurrency demo (Phase 3)

`POST /api/transfers` accepts `"mode": "fixed"` (mutex + stored procedure) or `"broken"`
(intentionally buggy, demo only).

```
curl -X POST localhost:8000/api/simulation/run -H 'Content-Type: application/json' \
  -d '{"mode":"broken","num_threads":10,"transfers_per_thread":5,"amount":"10.00","scenario":"same_account_contention"}'
curl -X POST localhost:8000/api/simulation/reset
```

Modes: `broken`, `fixed`, `db_only` (mutex off, stored procedure on).
Scenarios: `same_account_contention`, `random_mix`. See `DECISIONS.md` for the reasoning.

## Index demo (Phase 4)

```
curl -X POST localhost:8000/api/perf/seed-bulk          # 200,000 rows, guarded (replace=true to redo)
curl -X POST localhost:8000/api/perf/index/drop
curl 'localhost:8000/api/perf/search'                   # Seq Scan, with plan text and timings
curl -X POST localhost:8000/api/perf/index/create
curl 'localhost:8000/api/perf/search'                   # Index Scan
```

Bulk rows use ids >= 1,000,000,000 and survive `POST /api/simulation/reset`.
`pytest` deletes them (it restores the pristine seed). See `DECISIONS.md`.

## Frontend (Phase 5)

Plain HTML, CSS and JavaScript in `frontend/`, served by the backend at `/`. No build step, no
Node, no external libraries. Pages: Dashboard, New Transfer, Concurrency Demo ("Broken vs
Fixed", with **Run Both**), Statements, Reports, Query Performance.
