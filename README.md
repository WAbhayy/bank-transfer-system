# Bank Transfer System

A web-based banking simulation built with **Python, FastAPI and PostgreSQL**, featuring customer account management, secure money transfers, role-based authentication, and a concurrency demonstration comparing different synchronization strategies.

## 🚀 Live Demo

**Application:** https://bank-transfer-system-y8o3.onrender.com/

### Demo Customer Login Credentials

Want to explore the customer dashboard? Use either of these public demo accounts.

| Details | Demo Account 1 | Demo Account 2 |
|---|---|---|
| Name | DemoA | DemoB |
| Email | `demoa@gmail.com` | `demob@gmail.com` |
| Password | `123456789012` | `123456789012` |
| Account Number | `ACCdemo1` | `ACCdemo2` |
| Demo Balance | ₹50,000.00 | ₹50,000.00 |

**How to try it:**
1. Open the live application.
2. Navigate to Customer Login.
3. Enter either demo account's email and password.
4. Explore the dashboard, account details, statements and transfer functionality.

> **Note:** These are public demonstration accounts. Anyone can access them and perform test transactions. Do not enter personal or sensitive information. Demo balances are not real money. The hosted free service may take a little time to start after inactivity.

## ✨ Features

- Customer and administrator authentication.
- Role-based access control and protected API endpoints.
- Customer account and balance management.
- Money transfers using recipient account numbers.
- Transaction history and statements.
- Admin dashboard and customer creation.
- Concurrency simulation with Broken, Fixed and DB Only modes.
- Mutex-based synchronization and race-condition demonstration.
- PostgreSQL transactions and stored procedures.
- Database performance and concurrency testing.

## 🛠️ Technology Stack

- **Backend:** Python, FastAPI
- **Database:** PostgreSQL
- **Frontend:** HTML, CSS, JavaScript
- **Concurrency:** Python threading, mutex-style locks
- **Deployment:** Render
- **Database Hosting:** Neon PostgreSQL
- **Testing:** Pytest
- **API Testing:** Postman

## ⚙️ Local Setup

### Requirements

1. Install PostgreSQL 15 or newer and Python 3.11+.
2. Create the role and database (once):

```bash
psql -U postgres -c "CREATE ROLE bank LOGIN PASSWORD 'bank'" -c "CREATE DATABASE bank OWNER bank"
```

3. Copy `.env.example` to `.env`, set your local PostgreSQL values, and set `COOKIE_SECURE=false` for local HTTP only. Keep it `true` in production.
4. Install dependencies:

```bash
pip install -r backend/requirements.txt
```

5. Create the schema and seed data:

```bash
python scripts/init_db.py
```

Use `--reset` only when you intentionally want to rebuild the database. Existing databases receive the authentication migration on application startup without a reset.

## ▶️ Run the Application

```bash
cd backend
uvicorn app.main:app --port 8000 --workers 1
```

A single worker is intentional: the in-process account locks do not span multiple workers.

- **App (UI):** http://localhost:8000/
- **API Documentation:** http://localhost:8000/docs
- **Health Check:** http://localhost:8000/api/health

## 🔐 Authentication and Access Control

The shared `/api/auth/login` endpoint accepts the role `customer` or `admin`.

### Customer permissions

Customers can:
- Read their own profile, accounts, statements and transaction history.
- Transfer money using their own account and a recipient's account number.
- Make fixed-mode transfers.

Customers cannot access administrative operations or broken-mode transfers.

### Administrator permissions

Administrators can:
- Access the full demo data.
- Create customers and accounts.
- Run and reset concurrency simulations.
- Perform broken-mode transfers.
- Access administrative functionality.

Admin login is disabled unless both `ADMIN_EMAIL` and `ADMIN_PASSWORD` are configured. There is no default admin password.

Session cookies are HTTP-only. `COOKIE_SECURE` defaults to `true`; set it to `false` only in the local `.env` when serving over plain HTTP.

### Customer Password Setup

To set one password for all existing customers, run:

```bash
python scripts/set_customer_passwords.py
```

Set `CUSTOMER_PASSWORD` in the environment or local `.env`, or enter a password twice at the prompt.

The script requires at least 12 characters, only upserts password hashes, and applies the authentication migration. It does not reset or delete existing data.

Admins can use **Add Customer** to create a customer and their first account in one database transaction. The new customer receives the shared password configured through `CUSTOMER_PASSWORD`. Duplicate emails and account numbers are rejected.

## 🚀 Deploying and Updating on Render

1. Copy the appropriate Neon PostgreSQL connection URL and set it as `DATABASE_URL` in the web service environment.
2. Configure `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `CUSTOMER_PASSWORD` in the web service environment. Keep these values private.
3. Keep `COOKIE_SECURE=true` in production.
4. Deploy the service. Startup applies the idempotent authentication migration to the existing database.
5. Run `python scripts/set_customer_passwords.py` from the project root against the intended database to initialize passwords for existing customers.

Do not run `scripts/init_db.py --reset` against a database containing data you need to keep.

## 🧪 Tests

Tests use the real database and restore the seed state before each test.

```bash
cd backend
pytest
```

Run tests only against a dedicated local test database, never the hosted production database.

## ⚡ Concurrency Demonstration

The project includes a concurrency simulation that demonstrates what happens when multiple threads attempt to modify the same bank account simultaneously.

### Execution Modes

| Mode | Description |
|---|---|
| Broken | Intentionally demonstrates unsafe concurrent updates and race conditions. |
| Fixed | Uses mutex-style locking and a stored procedure to protect balance updates. |
| DB Only | Disables the application mutex and relies on the stored procedure and database-level concurrency control. |

### Scenarios

- `same_account_contention`
- `random_mix`

The simulation supports configurable thread counts, transfers per thread, transaction amounts and execution scenarios.

Example:

```bash
curl -X POST localhost:8000/api/simulation/run \
  -H 'Content-Type: application/json' \
  -d '{"mode":"broken","num_threads":10,"transfers_per_thread":5,"amount":"10.00","scenario":"same_account_contention"}'
```

Reset the simulation:

```bash
curl -X POST localhost:8000/api/simulation/reset
```

See `DECISIONS.md` for implementation reasoning.

## 🖥️ Frontend

The frontend uses plain HTML, CSS and JavaScript in `frontend/`, served directly by FastAPI.

No frontend build step, Node.js or external libraries are required.

Pages include:
- Dashboard
- New Transfer
- Concurrency Demo (Broken vs Fixed, with Run Both)
- Statements


