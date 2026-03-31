# Course Scheduling System

An automated course timetabling system powered by **Google OR-Tools CP-SAT**, built with a modern three-service architecture.

---

## Architecture Overview

```
┌─────────────────────────┐      HTTP/REST       ┌──────────────────────────┐
│   Frontend (Next.js)    │ ◄──────────────────► │   Backend (FastAPI)       │
│   localhost:3000        │                       │   localhost:8000          │
│   TypeScript + Tailwind │                       │   Python + Prisma Client  │
└─────────────────────────┘                       └──────────┬───────────────┘
                                                             │ Prisma ORM
                                                             ▼
                                                  ┌──────────────────────────┐
                                                  │  PostgreSQL (Docker)      │
                                                  │  localhost:5432           │
                                                  └──────────────────────────┘
```

---

## Security Design

### JWT Authentication (Two-Token Strategy)

| Token | TTL | Storage | Purpose |
|---|---|---|---|
| **Access Token** | 15 minutes | Zustand (memory) | Authenticate API requests |
| **Refresh Token** | 7 days | httpOnly cookie | Obtain new access tokens |

**Why this approach?**

- **httpOnly cookies** for the refresh token prevent JavaScript from reading it, protecting against **XSS attacks**. Even if malicious JS runs on your page, it cannot steal the refresh token.
- **Short-lived access tokens** (15 min) limit the damage window if an access token is somehow stolen. An attacker gets at most 15 minutes of access.
- **Refresh token rotation** — every refresh call issues a brand-new refresh token and invalidates the old one. This detects token theft: if an attacker uses a stolen refresh token, the legitimate user's next refresh will fail.
- **Server-side token storage** — refresh tokens are stored in the database. This allows instant invalidation on logout (the token is deleted from the DB), unlike purely stateless JWTs.

### Password Security

- **bcrypt** hashing with adaptive cost factor — even if the database is compromised, passwords remain computationally infeasible to crack.
- Minimum 8-character requirement enforced on both frontend (Zod) and backend (Pydantic).

### Password Reset

- Cryptographically random URL-safe token (32 bytes via `secrets.token_urlsafe`).
- Token expires after **60 minutes** and is **single-use** (marked `used=true` after consumption).
- Prevents email enumeration — the API always returns a success message regardless of whether the email exists.

### Other Protections

| Mechanism | Tool | Why |
|---|---|---|
| **Rate limiting** | `slowapi` (FastAPI) | Prevent brute-force on login/register |
| **CORS whitelist** | FastAPI middleware | Only the frontend origin can make credentialed requests |
| **Input validation** | Pydantic (backend) + Zod (frontend) | Reject malformed input early, prevent injection |
| **Role-based access** | JWT claims (`role`) | Admins can upload/run schedules; Users can only view |
| **File validation** | Type + size checks | Reject non-CSV/XLSX or oversized uploads |

> **Production note**: In production, set `secure=True` on the refresh token cookie (requires HTTPS) and replace the development `DATABASE_URL` and `SECRET_KEY` with secure values.

---

## Project Structure

```
Google_OR_Tools_Website/
├── docker-compose.yml          # PostgreSQL service
├── .env.example                # Root env template
├── README.md
│
├── backend/
│   ├── prisma/
│   │   └── schema.prisma       # Database schema (User, Schedule, etc.)
│   ├── app/
│   │   ├── main.py             # FastAPI app entry point
│   │   ├── config.py           # Settings (pydantic-settings)
│   │   ├── dependencies.py     # JWT dependency injection
│   │   ├── routers/
│   │   │   ├── auth.py         # /auth/* endpoints
│   │   │   ├── users.py        # /users/me endpoints
│   │   │   └── schedules.py    # /schedules/* endpoints
│   │   ├── services/
│   │   │   ├── auth_service.py
│   │   │   ├── user_service.py
│   │   │   └── schedule_service.py
│   │   ├── schemas/            # Pydantic request/response models
│   │   └── utils/
│   │       └── security.py     # JWT + bcrypt utilities
│   ├── uploads/                # Uploaded files (gitignored)
│   ├── requirements.txt
│   └── .env                    # Backend env vars (gitignored)
│
└── frontend/
    ├── src/
    │   ├── app/
    │   │   ├── (auth)/         # Login, signup, password pages
    │   │   └── (app)/          # Protected app pages
    │   │       ├── home/
    │   │       ├── timetable/  # Admin: file upload + start solver
    │   │       ├── history/    # Schedule history list
    │   │       │   └── [id]/   # Schedule result detail
    │   │       └── account/    # Profile management
    │   ├── components/
    │   │   ├── navbar.tsx
    │   │   └── change-password-modal.tsx
    │   ├── lib/
    │   │   ├── api.ts          # Axios client + API functions
    │   │   └── utils.ts
    │   ├── store/
    │   │   └── auth.ts         # Zustand auth store (persisted)
    │   └── types/
    │       └── index.ts        # Shared TypeScript types
    ├── package.json
    ├── tailwind.config.ts
    └── .env.local              # Frontend env vars
```

---

## Prerequisites

- **Node.js** v18+
- **Python** 3.11+
- **Docker** & **Docker Compose**
- **npm** (or pnpm/yarn)

---

## Quick Start

### 1. Clone and configure environment

```bash
# Copy env files
cp .env.example .env
cp backend/.env.example backend/.env
cp frontend/.env.local.example frontend/.env.local
```

Edit `backend/.env` if you changed the database credentials in `.env`.

---

### 2. Start the Database (Docker)

```bash
docker compose up -d
```

Verify it's running:

```bash
docker compose ps
# or
docker logs course_scheduler_db
```

Stop the database:

```bash
docker compose down
```

Stop and remove all data:

```bash
docker compose down -v
```

---

### 3. Set up and run the Backend

```bash
cd backend

# Create and activate virtual environment
python -m venv .venv
source .venv/bin/activate          # macOS/Linux
# .venv\Scripts\activate           # Windows

# Install dependencies
pip install -r requirements.txt

# Generate Prisma client (run after any schema change)
python -m prisma generate

# Run database migrations (creates tables)
python -m prisma migrate dev --name init

# Start the development server
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

API docs available at: **http://localhost:8000/docs**

---

### 4. Set up and run the Frontend

```bash
cd frontend

# Install dependencies
npm install

# Start the development server
npm run dev
```

App available at: **http://localhost:3000**

---

## Creating the First Admin Account

After starting the backend, register a normal account through the UI or API, then manually promote it to Admin:

```bash
# Connect to the database
docker exec -it course_scheduler_db psql -U scheduler -d course_scheduler

# Promote a user to Admin
UPDATE users SET role = 'ADMIN' WHERE email = 'your@email.com';

\q
```

---

## API Endpoints Reference

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `POST` | `/auth/register` | Public | Create new account |
| `POST` | `/auth/login` | Public | Login, receive tokens |
| `POST` | `/auth/logout` | Bearer | Logout, clear refresh token |
| `POST` | `/auth/refresh` | Cookie | Rotate tokens |
| `POST` | `/auth/forgot-password` | Public | Request password reset |
| `POST` | `/auth/reset-password` | Public | Reset with token |
| `POST` | `/auth/change-password` | Bearer | Change own password |
| `GET` | `/users/me` | Bearer | Get current user profile |
| `PATCH` | `/users/me` | Bearer | Update profile |
| `POST` | `/users/me/avatar` | Bearer | Upload avatar |
| `GET` | `/schedules/` | Bearer | List schedules |
| `POST` | `/schedules/` | Admin | Upload file + start solver |
| `GET` | `/schedules/{id}` | Bearer | Get schedule detail |
| `DELETE` | `/schedules/{id}` | Admin | Delete schedule |
| `GET` | `/health` | Public | Health check |

---

## Database Schema

```
User ──< Schedule ──< ScheduleEntry
  │
  ├──< RefreshToken
  └──< PasswordResetToken
```

---

## Adding the OR-Tools Solver

The solver integration point is in [backend/app/routers/schedules.py](backend/app/routers/schedules.py) — look for the `TODO` comment in the `create_schedule` endpoint:

```python
# TODO: trigger background task for OR-Tools CP-SAT solver
# background_tasks.add_task(run_solver, schedule_id, db)
```

Implement your CP-SAT solver in `backend/app/services/schedule_service.py` or a dedicated `backend/solver/` module. The solver should:

1. Read the uploaded file path from the `Schedule` record
2. Parse the CSV/XLSX with `pandas`
3. Run the CP-SAT model
4. Save results as `ScheduleEntry` records via Prisma
5. Update the `Schedule.status` → `COMPLETE` and `Schedule.result` → `FEASIBLE` or `INFEASIBLE`

---

## Running Services Summary

| Service | Command | URL |
|---------|---------|-----|
| Database | `docker compose up -d` | `localhost:5432` |
| Backend | `uvicorn app.main:app --reload` (in `backend/`) | `http://localhost:8000` |
| Frontend | `npm run dev` (in `frontend/`) | `http://localhost:3000` |
| API Docs | — | `http://localhost:8000/docs` |
