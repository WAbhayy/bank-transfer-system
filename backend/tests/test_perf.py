"""Phase 4: index demo. Assertions are on plan shape (scan type), never on raw timings."""
import pytest

INDEX_NAME = "idx_transactions_created_at"
INDEX_SCANS = {"Index Scan", "Bitmap Index Scan", "Index Only Scan"}


@pytest.fixture(autouse=True)
def restore_index(client):
    """Tests drop the index; always leave it in place for the rest of the suite."""
    yield
    client.post("/api/perf/index/create")


def test_seed_bulk_inserts_validates_and_is_idempotent(client):
    r = client.post("/api/perf/seed-bulk")  # default body: 200,000 rows
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["inserted_rows"] >= 200_000
    assert body["already_seeded"] is False and body["bulk_rows_total"] == body["inserted_rows"]

    # Guard: a second call inserts nothing.
    again = client.post("/api/perf/seed-bulk").json()
    assert again["already_seeded"] is True and again["inserted_rows"] == 0
    assert again["bulk_rows_total"] == body["inserted_rows"]

    # Rows are valid and realistic: inside the default window, valid accounts, mixed status.
    rows = client.get("/api/transactions?from=2025-06-15&to=2025-06-16&limit=1000").json()
    assert 300 < len(rows) < 900
    assert all(t["created_at"].startswith("2025-06-15") for t in rows)
    assert all(t["sender_account_number"] != t["receiver_account_number"] for t in rows)
    assert {t["status"] for t in rows} <= {"SUCCESS", "FAILED"}

    # replace=true swaps the set for a new one of the requested size.
    swapped = client.post("/api/perf/seed-bulk", json={"rows": 10_000, "replace": True}).json()
    assert swapped["replaced"] is True and swapped["bulk_rows_total"] == 10_000

    assert client.post("/api/perf/seed-bulk", json={"rows": 5}).status_code == 422
    assert client.post("/api/perf/seed-bulk", json={"rows": 2_000_000}).status_code == 422


def test_index_cycle_changes_the_plan(client):
    client.post("/api/perf/seed-bulk")

    dropped = client.post("/api/perf/index/drop").json()
    assert dropped["index_exists"] is False and dropped["changed"] is True
    assert client.post("/api/perf/index/drop").json()["changed"] is False  # idempotent

    without = client.get("/api/perf/search").json()
    assert without["index_exists"] is False
    assert without["scan_type"] == "Seq Scan" and without["used_index"] is False
    assert "Seq Scan on transactions" in without["plan_text"]
    assert without["table_rows"] >= 200_000
    assert 0 < without["rows_returned"] < without["table_rows"] * 0.01  # selective range
    assert without["execution_time_ms"] > 0

    created = client.post("/api/perf/index/create").json()
    assert created["index_exists"] is True and created["changed"] is True
    assert client.post("/api/perf/index/create").json()["changed"] is False

    with_index = client.get("/api/perf/search").json()
    assert with_index["index_exists"] is True
    assert with_index["scan_type"] in INDEX_SCANS and with_index["used_index"] is True
    assert INDEX_NAME in with_index["plan_text"]
    assert any(n["index"] == INDEX_NAME for n in with_index["scan_nodes"])
    assert "planning_time_ms" in with_index

    # Same question, same answer; only the access path changed.
    assert with_index["rows_returned"] == without["rows_returned"]
    assert with_index["from"] == without["from"] and with_index["to"] == without["to"]


def test_simulation_reset_keeps_bulk_rows(client):
    client.post("/api/perf/seed-bulk", json={"rows": 10_000})
    sim = client.post("/api/simulation/run", json={"mode": "fixed", "num_threads": 4, "transfers_per_thread": 2})
    assert sim.status_code == 200 and sim.json()["integrity_ok"] is True

    reset = client.post("/api/simulation/reset")
    assert reset.status_code == 200
    assert reset.json()["transactions_deleted"] == 8  # only the simulation rows
    # 6 seed rows + 10,000 bulk rows remain.
    assert client.get("/api/perf/search").json()["table_rows"] == 10_006


def test_search_validation_and_small_table_note(client):
    assert client.get("/api/perf/search?from=2025-02-01&to=2025-01-01").status_code == 422
    assert client.get("/api/perf/search?from=garbage").status_code == 422
    small = client.get("/api/perf/search").json()  # no bulk rows in this test
    # Tiny table: any plan is fine, but the response must say the demo needs data.
    assert small["table_rows"] == 6
    assert "small" in small["note"] and "seed-bulk" in small["note"]
