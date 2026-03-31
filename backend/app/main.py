from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from prisma import Prisma
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from app.config import settings
from app.dependencies import set_db
from app.routers import auth, rooms, schedules, users

limiter = Limiter(key_func=get_remote_address)


@asynccontextmanager
async def lifespan(app: FastAPI):
    db = Prisma()
    await db.connect()
    set_db(db)

    # Ensure upload directory exists (for temporary schedule files)
    (Path(settings.upload_dir) / "schedules").mkdir(parents=True, exist_ok=True)

    yield

    await db.disconnect()


app = FastAPI(
    title="Course Scheduler API",
    description="Backend API for automated course timetabling using Google OR-Tools CP-SAT",
    version="1.0.0",
    lifespan=lifespan,
)

# Rate limiting
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

# CORS — allow only the frontend origin
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_url],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Routers
app.include_router(auth.router)
app.include_router(users.router)
app.include_router(rooms.router)
app.include_router(schedules.router)


@app.get("/health")
async def health():
    return {"status": "ok"}
