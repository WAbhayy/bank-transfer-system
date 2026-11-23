"""Create the schema and seed data in the local Postgres.

Runs db/01..05 in order. db/06_index_demo.sql is deliberately NOT run: it
bulk-loads 200k rows and is meant to be run by hand.

Usage (from the repo root, with backend dependencies installed):
    python scripts/init_db.py            # initialise an empty database
    python scripts/init_db.py --reset    # drop everything in `public` first

The database and role must already exist (see README.md).
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

import psycopg  # noqa: E402

from app.config import settings  # noqa: E402

SCRIPTS = [
    "01_schema.sql",
    "02_procedure_transfer.sql",
    "03_trigger_logging.sql",
    "04_seed.sql",
    "05_reports.sql",
]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--reset", action="store_true", help="drop and recreate schema public first")
    args = parser.parse_args()

    try:
        conn = psycopg.connect(settings.database_url, autocommit=True, connect_timeout=5)
    except psycopg.Error as exc:
        print(f"Cannot connect to Postgres at {settings.postgres_host}:{settings.postgres_port}: {exc}")
        return 2

    with conn:
        if args.reset:
            conn.execute("DROP SCHEMA public CASCADE")
            conn.execute("CREATE SCHEMA public")
            print("Reset schema public")
        elif conn.execute("SELECT to_regclass('public.accounts') IS NOT NULL").fetchone()[0]:
            print("Database already initialised. Use --reset to rebuild it.")
            return 1

        for name in SCRIPTS:
            sql = (ROOT / "db" / name).read_text(encoding="utf-8")
            with conn.transaction():
                conn.execute(sql)  # no parameters -> multi-statement script is allowed
            print(f"Ran db/{name}")
    print("Done.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
