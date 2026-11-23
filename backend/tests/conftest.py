"""Tests run against the real local Postgres configured in ../.env (seeded by scripts/init_db.py).

Before every test the seed state is restored:
  - transactions with id >= 1000 are deleted (ids < 1000 are seed history)
  - accounts/customers created by tests are deleted
  - the 8 seed balances are put back
"""
from __future__ import annotations

import psycopg
import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app

SEED_BALANCES = {
    1: "10000.00", 2: "45000.00", 3: "75000.00", 4: "25000.50",
    5: "100000.00", 6: "18500.75", 7: "62000.00", 8: "33000.25",
}


def _reset_seed_state() -> None:
    with psycopg.connect(settings.database_url, autocommit=False) as conn:
        conn.execute("DELETE FROM transactions WHERE transaction_id >= 1000")
        conn.execute("DELETE FROM accounts WHERE account_id > 8")
        conn.execute("DELETE FROM customers WHERE customer_id > 5")
        for account_id, balance in SEED_BALANCES.items():
            # Direct UPDATE: the debit trigger is a no-op without transfer context.
            conn.execute("UPDATE accounts SET balance = %s WHERE account_id = %s", (balance, account_id))
        conn.commit()


@pytest.fixture(scope="session", autouse=True)
def _database_available():
    try:
        with psycopg.connect(settings.database_url, connect_timeout=5) as conn:
            conn.execute("SELECT 1 FROM accounts LIMIT 1")
    except Exception as exc:  # noqa: BLE001
        pytest.exit(
            f"Cannot reach the seeded Postgres at {settings.postgres_host}:{settings.postgres_port} "
            f"({exc}). Run `python scripts/init_db.py` first.",
            returncode=2,
        )


@pytest.fixture(autouse=True)
def reset_state(_database_available):
    _reset_seed_state()
    yield
    _reset_seed_state()


@pytest.fixture(scope="session")
def client(_database_available):
    with TestClient(app) as c:  # runs lifespan: opens the pool
        yield c


def balance_of(client: TestClient, account_id: int) -> str:
    return client.get(f"/api/accounts/{account_id}").json()["balance"]
