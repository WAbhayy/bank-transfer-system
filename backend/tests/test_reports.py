def test_statement_seed_history(client):
    r = client.get("/api/accounts/2/statement")
    assert r.status_code == 200
    body = r.json()
    assert body["account"]["account_id"] == 2
    assert body["from"] is None and body["to"] is None
    entries = body["entries"]
    # Seed: txn 1 (2 -> 3, DEBIT) and txn 6 (8 -> 2, CREDIT).
    assert [e["transaction_id"] for e in entries] == [1, 6]
    assert entries[0]["direction"] == "DEBIT"
    assert entries[0]["counterparty_account_number"] == "ACC00000003"
    assert entries[0]["counterparty_name"] == "Arjun Mehta"
    assert entries[0]["amount"] == "2500.00"
    assert entries[1]["direction"] == "CREDIT"
    assert entries[1]["counterparty_account_id"] == 8


def test_statement_after_transfers_and_failed_rows(client):
    ok = client.post("/api/transfers", json={"sender_id": 2, "receiver_id": 3, "amount": "100.00"}).json()
    bad = client.post("/api/transfers", json={"sender_id": 2, "receiver_id": 3, "amount": "999999.00"}).json()
    entries = client.get("/api/accounts/2/statement").json()["entries"]
    by_id = {e["transaction_id"]: e for e in entries}
    assert by_id[ok["transaction_id"]]["status"] == "SUCCESS"
    failed = by_id[bad["error"]["transaction_id"]]
    assert failed["status"] == "FAILED" and failed["failure_reason"] == "Insufficient funds"
    # Receiver sees the successful one as a CREDIT.
    credit = [e for e in client.get("/api/accounts/3/statement").json()["entries"]
              if e["transaction_id"] == ok["transaction_id"]]
    assert credit and credit[0]["direction"] == "CREDIT"


def test_statement_date_range_and_errors(client):
    assert client.get("/api/accounts/2/statement?to=2000-01-01").json()["entries"] == []
    assert client.get("/api/accounts/2/statement?from=2999-01-01").json()["entries"] == []
    assert len(client.get("/api/accounts/2/statement?from=2000-01-01&to=2999-01-01").json()["entries"]) == 2
    assert client.get("/api/accounts/2/statement?from=2026-02-01&to=2026-01-01").status_code == 422
    assert client.get("/api/accounts/2/statement?from=garbage").status_code == 422
    assert client.get("/api/accounts/99999/statement").status_code == 404


def test_most_active_seed(client):
    rows = client.get("/api/reports/most-active").json()
    # Seed SUCCESS transfers: 1:(2,3) 2:(5,1) 3:(4,6) 4:(7,8) 6:(8,2); FAILED #5 not counted.
    assert [r["account_id"] for r in rows[:2]] == [2, 8]
    assert rows[0]["transfer_count"] == 2 and rows[0]["total_amount"] == "2575.50"
    assert rows[1]["transfer_count"] == 2 and rows[1]["total_amount"] == "575.50"
    counts = {r["account_id"]: r["transfer_count"] for r in rows}
    assert counts[3] == 1 and counts[4] == 1  # account 3/4: FAILED txn 5 ignored
    assert len(rows) == 8


def test_most_active_reflects_new_transfers_and_limit(client):
    for _ in range(3):
        assert client.post("/api/transfers", json={"sender_id": 6, "receiver_id": 7, "amount": "1.00"}).status_code == 200
    client.post("/api/transfers", json={"sender_id": 6, "receiver_id": 7, "amount": "9999999.00"})  # FAILED
    rows = client.get("/api/reports/most-active?limit=2").json()
    assert len(rows) == 2
    assert rows[0]["account_id"] in (6, 7) and rows[0]["transfer_count"] >= 4
    assert client.get("/api/reports/most-active?limit=0").status_code == 422
    assert client.get("/api/reports/most-active?limit=101").status_code == 422
