from __future__ import annotations

from fastapi import APIRouter

from ..db import get_connection
from ..errors import ApiError
from ..schemas import CustomerCreate, CustomerOut

router = APIRouter(prefix="/customers", tags=["customers"])

_COLS = "customer_id, full_name, email, phone, created_at"


@router.get("", response_model=list[CustomerOut])
def list_customers():
    with get_connection() as conn:
        return conn.execute(f"SELECT {_COLS} FROM customers ORDER BY customer_id").fetchall()


@router.post("", response_model=CustomerOut, status_code=201)
def create_customer(body: CustomerCreate):
    with get_connection() as conn:
        # A duplicate email raises UniqueViolation -> clean 409 in main.py.
        return conn.execute(
            f"INSERT INTO customers (full_name, email, phone) VALUES (%s, %s, %s) RETURNING {_COLS}",
            (body.full_name.strip(), body.email.strip().lower(), body.phone),
        ).fetchone()


@router.get("/{customer_id}", response_model=CustomerOut)
def get_customer(customer_id: int):
    with get_connection() as conn:
        row = conn.execute(
            f"SELECT {_COLS} FROM customers WHERE customer_id = %s", (customer_id,)
        ).fetchone()
    if row is None:
        raise ApiError(404, "customer_not_found", f"Customer {customer_id} does not exist")
    return row
