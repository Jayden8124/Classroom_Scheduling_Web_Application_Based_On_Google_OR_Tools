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
│   │   ├── schema.prisma       # Database schema (User, Schedule, Room, etc.)
│   │   └── migrations/         # Prisma migration history
│   ├── app/
│   │   ├── main.py             # FastAPI app entry point
│   │   ├── config.py           # Settings (pydantic-settings)
│   │   ├── dependencies.py     # JWT dependency injection
│   │   ├── routers/
│   │   │   ├── auth.py         # /auth/* endpoints
│   │   │   ├── users.py        # /users/me endpoints
│   │   │   ├── rooms.py        # /rooms/* endpoints
│   │   │   └── schedules.py    # /schedules/* endpoints
│   │   ├── services/
│   │   │   ├── auth_service.py
│   │   │   ├── user_service.py
│   │   │   ├── room_service.py
│   │   │   ├── auto_map_service.py  # Activity → Time Only / Standing mapper
│   │   │   └── schedule_service.py
│   │   ├── solver/             # OR-Tools CP-SAT solver
│   │   │   ├── runner.py       # Background task bridge (FastAPI → Solver)
│   │   │   ├── solver.py       # TimetableSolver (CP-SAT)
│   │   │   ├── model.py        # Constraint model builder
│   │   │   ├── constraints.py  # Hard & soft constraint definitions
│   │   │   ├── data_loader.py  # CSV/XLSX → solver data structures
│   │   │   ├── config.py       # Solver configuration & objective weights
│   │   │   └── validator.py    # Solution validator
│   │   ├── schemas/            # Pydantic request/response models
│   │   └── utils/
│   │       └── security.py     # JWT + bcrypt utilities
│   ├── data/                   # Reference CSV files for the solver
│   │   ├── Room.csv            # Fallback room list
│   │   ├── EspeciallyRoomType.csv # Special room type mapping
│   │   ├── NoRoom_HasTime.csv  # Time Only activity reference
│   │   └── NoRoom_NoTime.csv   # Standing activity reference
│   ├── uploads/                # Uploaded schedule files (gitignored)
│   ├── requirements.txt
│   └── .env.example            # Backend env template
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
    │   │       ├── rooms/      # Room management
    │   │       └── account/    # Profile management
    │   ├── components/
    │   │   ├── navbar.tsx
    │   │   └── change-password-modal.tsx
    │   ├── lib/
    │   │   ├── api.ts          # Axios client + API functions
    │   │   └── utils.ts
    │   ├── store/
    │   │   ├── auth.ts         # Zustand auth store (persisted)
    │   │   └── timetable.ts    # Zustand timetable state
    │   └── types/
    │       └── index.ts        # Shared TypeScript types
    ├── package.json
    ├── tailwind.config.ts
    └── .env.local.example      # Frontend env template
```

---

## OR-Tools CP-SAT Solver

### Overview

The solver runs as a **background task** after a schedule is created. It reads the uploaded CSV/XLSX, builds a CP-SAT model, solves it, and saves all results directly to PostgreSQL via Prisma — no intermediate files.

```
POST /schedules/ (Admin)
        ↓
  parse & validate file
        ↓
  background_tasks.add_task(run_solver_task, ...)
        ↓
  CP-SAT model → solve → ScheduleEntry records saved to DB
        ↓
  Schedule.status → COMPLETED / FAILED
```

---

### Hard Constraints

Hard constraints **must** be satisfied for a solution to be valid. If any are violated the solver returns `INFEASIBLE`.

| ID | Constraint | Description |
|---|---|---|
| H1 | **Room no-overlap** | A room cannot be used by two activities at the same time |
| H2 | **Teacher no-overlap** | A teacher cannot teach two activities at the same time |
| H3 | **Lecture before lab** | Lab start >= Lecture end for paired (L -> P) courses |
| H7 | **Course completion** | Every activity must be assigned a time slot (no "Unassigned") |
| H9 | **Split same room** | Sub-sessions of a split component must use the same room |

To add a new hard constraint, add a method `_add_your_constraint()` in [backend/app/solver/constraints.py](backend/app/solver/constraints.py) and call it inside `add_hard_constraints()`.

---

### Soft Constraints (Objective Function)

Soft constraints are **penalty-based** — violations are allowed but increase the objective value which the solver minimises. Each constraint has a configurable weight in [backend/app/solver/config.py](backend/app/solver/config.py).

Weights are **normalized** so that `weight x typical_raw` reflects the intended priority. BoolVar constraints (S1-S3) produce small raw values (~2-5), while span-based constraints (S6-S7) produce large raw values (~50-3400), so their weights are scaled down accordingly.

| Rank | Constraint | Default Weight | Description |
|---|---|---|---|
| 1 | `cohort_clash` | **500** | Required courses for the same cohort/year should not overlap |
| 2 | `cross_teaching` | **200** | Cross-taught sections prefer to share the same day |
| 3 | `split_same_day` | **150** | Sub-sessions of a split component prefer the same day |
| 4 | `same_room` | **100** | Same course/type prefers a consistent room across sections |
| 5 | `day_balance` | **60** | Activities spread evenly across the week |
| 6 | `day_compact` | **8** | Minimise intra-day span (compact schedule per day) |
| 7 | `teacher_idle` | **1** | Minimise teacher idle gaps per day |
| 8 | `over_capacity` | **3** | Mild penalty for room overflow (soft, tiered) |
| 9 | `room_balance` | **10** | Even room utilisation (max-min + deviation from target) |
| - | `capacity_waste` | **1** | Tiebreaker — avoid assigning oversized rooms (>30% waste threshold) |

To **adjust priority**, change the weight values in `AppConfig` in `config.py`.

To **add a new soft constraint**:
1. Add a method `_add_your_penalty()` returning a `list` of penalty terms in `constraints.py`
2. Register it inside `add_soft_constraints()` using `_register("name", weight, terms)`
3. Add the corresponding `weight_your_constraint: int` field to `AppConfig` in `config.py`

---

### Validation

The validator ([backend/app/solver/validator.py](backend/app/solver/validator.py)) checks a solved result CSV against hard and soft constraints.

**Run from the command line:**

```bash
cd backend
source .venv/bin/activate
python -m app.solver.validator path/to/result.csv
```

The result CSV must have columns: `Department`, `Program`, `Year`, `Course ID`, `Subject (English)`, `Type`, `Credit`, `L-P-S`, `Subject Group`, `Teacher`, `Group`, `Pair`, `Day`, `Time`, `Building`, `Room`.

**Exit code:** `0` = all hard constraints pass, `1` = at least one ERROR found.

**Notes:**
- Room overlaps are checked per **(Building, Room)** — room `201` in `SC08` and `201` in `SC02` are separate rooms.
- Cross-year deduplicated rows (same course/section shared across year groups with identical day, time, room, and teacher) are automatically skipped in overlap checks.
- Multi-teacher cells (comma-separated) are exploded so each teacher is checked individually.

| ID | Check | Severity | Description |
|---|---|---|---|
| H1 | `room_no_overlap` | ERROR | No two activities share the same room (building+room) at the same time |
| H2 | `teacher_no_overlap` | ERROR | No teacher teaches two overlapping activities |
| H3 | `lecture_before_lab` | ERROR | Lab start >= Lecture end for paired courses |
| H7 | `course_completion` | ERROR | No activity left "Unassigned" |
| H9 | `split_same_room` | ERROR | Split components use the same room |
| W1 | `student_cohort_clash` | WARNING | Required courses for same cohort overlap (soft) |
| W2 | `capacity_warning` | WARNING | Enrollment exceeds room capacity |

---

### Solver Parameters

Configured in `_make_config()` inside [backend/app/solver/runner.py](backend/app/solver/runner.py):

| Parameter | Default | Description |
|---|---|---|
| `max_time_in_seconds` | `600` | Maximum solver wall time (10 minutes) |
| `num_search_workers` | `8` | Parallel search threads (set to CPU core count) |
| `relative_gap_limit` | `0.03` | Stop early when solution is within 3% of optimal |

The solver also computes the **optimality gap percentage** (`gap_percentage`) after solving, which is stored in the Schedule record and displayed in the history detail UI.

---

### Activity Types

| Type | Behaviour |
|---|---|
| **Normal** | Assigned a room + time slot |
| **Time Only** | Assigned a time slot only (no room needed) |
| **Standing** | No time slot, no room — shown as standing entry |

Activities are auto-classified via `auto_map_service.py` using the reference CSVs in `backend/data/`.

---

## Prerequisites

- **Node.js** v18+
- **Python** 3.11+
- **Docker** & **Docker Compose**
- **npm** (or pnpm/yarn)

---

## Quick Start

### 1. Clone the repository

```bash
git clone https://github.com/Jayden8124/Classroom_Scheduling_Web_Application_Based_On_Google_OR_Tools.git
cd Classroom_Scheduling_Web_Application_Based_On_Google_OR_Tools
```

After cloning, the project root contains three things you will work with:

- `docker-compose.yml` — starts PostgreSQL
- `backend/` — FastAPI + OR-Tools solver (Python)
- `frontend/` — Next.js app (TypeScript)

You will need **three terminal windows** open at the same time (one for the database, one for the backend, one for the frontend).

---

### 2. Configure environment files

From the project root:

```bash
# Copy env files
cp .env.example .env
cp backend/.env.example backend/.env
cp frontend/.env.local.example frontend/.env.local
```

Edit `backend/.env` — at minimum replace `SECRET_KEY` with a secure random value:

```bash
openssl rand -hex 32
```

Paste the generated string into `SECRET_KEY=` inside `backend/.env`.

---

### 3. Start the Database (Docker)

Make sure Docker Desktop is running, then from the **project root**:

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

### 4. Set up and run the Backend

Open a **new terminal** at the project root, then:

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

### 5. Set up and run the Frontend

Open **another new terminal** at the project root, then:

```bash
cd frontend

# Install dependencies
npm install

# Start the development server
npm run dev
```

App available at: **http://localhost:3000**

---

### 6. Verify everything is running

You should now have three services up:

| Service  | Where it runs                  | Check                              |
|----------|--------------------------------|------------------------------------|
| Database | Docker (`localhost:5432`)      | `docker compose ps`                |
| Backend  | Terminal 2 (`localhost:8000`)  | Open http://localhost:8000/docs    |
| Frontend | Terminal 3 (`localhost:3000`)  | Open http://localhost:3000         |

Then continue to [Creating the First Admin Account](#creating-the-first-admin-account) below to promote your first user to admin.

---

### Troubleshooting

- **`docker compose up -d` fails** — make sure Docker Desktop is running and ports `5432` is not already in use.
- **`prisma migrate dev` fails with connection error** — the database container is not up yet. Run `docker compose ps` and wait for it to become healthy.
- **`ModuleNotFoundError` when running uvicorn** — your virtualenv is not activated. Re-run `source .venv/bin/activate` inside `backend/`.
- **Frontend cannot reach backend** — confirm `frontend/.env.local` points to `http://localhost:8000` and that the backend terminal is still running.
- **`SECRET_KEY` errors on backend startup** — you forgot to fill in `backend/.env`. Generate one with `openssl rand -hex 32`.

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
| `GET` | `/rooms/` | Bearer | List rooms |
| `POST` | `/rooms/` | Admin | Add room |
| `PATCH` | `/rooms/{id}` | Admin | Update room |
| `DELETE` | `/rooms/{id}` | Admin | Delete room |
| `POST` | `/rooms/upload` | Admin | Bulk upload rooms from CSV |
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
  ├──< PasswordResetToken
  ├──< Building ──< Room
  └──< Room
```

---

## Running Services Summary

| Service | Command | URL |
|---------|---------|-----|
| Database | `docker compose up -d` | `localhost:5432` |
| Backend | `uvicorn app.main:app --reload` (in `backend/`) | `http://localhost:8000` |
| Frontend | `npm run dev` (in `frontend/`) | `http://localhost:3000` |
| API Docs | — | `http://localhost:8000/docs` |