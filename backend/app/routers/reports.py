from __future__ import annotations

from fastapi import APIRouter, Query

from ..db import get_connection
from ..schemas import MostActiveAccount

router = APIRouter(prefix="/reports", tags=["reports"])

# Report 2 from db/05_reports.sql, with the LIMIT bound as a parameter.
_MOST_ACTIVE_SQL = """
    SELECT a.account_id, a.account_number, c.full_name,
           COUNT(*) AS transfer_count, SUM(t.amount) AS total_amount
    FROM transactions t
    JOIN accounts a
      ON a.account_id = t.sender_account_id OR a.account_id = t.receiver_account_id
    JOIN customers c ON c.customer_id = a.customer_id
    WHERE t.status = 'SUCCESS'
    GROUP BY a.account_id, a.account_number, c.full_name
    ORDER BY transfer_count DESC, total_amount DESC, a.account_id
    LIMIT %s
"""


@router.get("/most-active", response_model=list[MostActiveAccount])
def most_active(limit: int = Query(default=10, ge=1, le=100)):
    with get_connection() as conn:
        return conn.execute(_MOST_ACTIVE_SQL, (limit,)).fetchall()
