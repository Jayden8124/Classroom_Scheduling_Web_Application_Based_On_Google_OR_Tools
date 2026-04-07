import re
from datetime import datetime, timezone

from fastapi import HTTPException, status
from prisma import Prisma
from prisma.enums import Role


def _normalize_email(email: str) -> str:
    """Lowercase + strip so emails are unique regardless of letter case."""
    return (email or "").strip().lower()


def _validate_password_strength(password: str) -> None:
    """Enforce: at least 8 chars, must contain a letter and a digit."""
    if len(password) < 8:
        raise HTTPException(
            status_code=400,
            detail="Password must be at least 8 characters",
        )
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        raise HTTPException(
            status_code=400,
            detail="Password must contain both letters and numbers",
        )

from app.schemas.auth import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    RegisterRequest,
    ResetPasswordRequest,
)
from app.utils.security import (
    create_access_token,
    create_refresh_token,
    generate_reset_token,
    hash_password,
    verify_password,
)


async def register_user(data: RegisterRequest, db: Prisma):
    if data.password != data.confirm_password:
        raise HTTPException(status_code=400, detail="Passwords do not match")

    _validate_password_strength(data.password)

    email = _normalize_email(data.email)
    existing = await db.user.find_unique(where={"email": email})
    if existing:
        raise HTTPException(status_code=409, detail="Email already registered")

    assigned_role = Role.ADMIN if data.role == "ADMIN" else Role.USER
    user = await db.user.create(
        data={
            "email": email,
            "passwordHash": hash_password(data.password),
            "title": data.title,
            "firstName": data.first_name,
            "lastName": data.last_name,
            "department": data.department,
            "program": data.program,
            "role": assigned_role,
        }
    )
    return user


async def login_user(data: LoginRequest, db: Prisma):
    user = await db.user.find_unique(where={"email": _normalize_email(data.email)})

    if not user or not verify_password(data.password, user.passwordHash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )

    role_str = user.role if isinstance(user.role, str) else user.role.value
    token_data = {"sub": user.id, "email": user.email, "role": role_str}
    access_token = create_access_token(token_data)
    refresh_token, expires_at = create_refresh_token(token_data)

    # Store refresh token in DB
    await db.refreshtoken.create(
        data={
            "token": refresh_token,
            "userId": user.id,
            "expiresAt": expires_at,
        }
    )

    return user, access_token, refresh_token, expires_at


async def refresh_tokens(refresh_token: str, db: Prisma):
    from jose import JWTError

    from app.utils.security import decode_token

    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or expired refresh token",
    )

    try:
        payload = decode_token(refresh_token)
        if payload.get("type") != "refresh":
            raise credentials_exception
        user_id: str = payload.get("sub")
    except JWTError:
        raise credentials_exception

    stored = await db.refreshtoken.find_unique(where={"token": refresh_token})
    if not stored or stored.userId != user_id:
        raise credentials_exception

    if stored.expiresAt.replace(tzinfo=timezone.utc) < datetime.now(timezone.utc):
        await db.refreshtoken.delete(where={"id": stored.id})
        raise credentials_exception

    user = await db.user.find_unique(where={"id": user_id})
    if not user:
        raise credentials_exception

    # Rotate: delete old, issue new
    await db.refreshtoken.delete(where={"id": stored.id})

    role_str = user.role if isinstance(user.role, str) else user.role.value
    token_data = {"sub": user.id, "email": user.email, "role": role_str}
    new_access = create_access_token(token_data)
    new_refresh, new_expires = create_refresh_token(token_data)

    await db.refreshtoken.create(
        data={"token": new_refresh, "userId": user.id, "expiresAt": new_expires}
    )

    return new_access, new_refresh, new_expires


async def logout_user(refresh_token: str | None, db: Prisma):
    if refresh_token:
        await db.refreshtoken.delete_many(where={"token": refresh_token})


async def forgot_password(data: ForgotPasswordRequest, db: Prisma):
    user = await db.user.find_unique(where={"email": _normalize_email(data.email)})

    # Always return success to prevent email enumeration
    if not user:
        return None, None

    # Invalidate old tokens
    await db.passwordresettoken.delete_many(where={"userId": user.id})

    token, expires_at = generate_reset_token()
    await db.passwordresettoken.create(
        data={"token": token, "userId": user.id, "expiresAt": expires_at}
    )

    # In production: send email with reset link
    # For development: return token directly
    return token, user.email


async def reset_password(data: ResetPasswordRequest, db: Prisma):
    if data.new_password != data.confirm_password:
        raise HTTPException(status_code=400, detail="Passwords do not match")

    _validate_password_strength(data.new_password)

    record = await db.passwordresettoken.find_unique(where={"token": data.token})
    if not record or record.used:
        raise HTTPException(status_code=400, detail="Invalid or expired reset token")

    if record.expiresAt.replace(tzinfo=timezone.utc) < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Reset token has expired")

    await db.user.update(
        where={"id": record.userId},
        data={"passwordHash": hash_password(data.new_password)},
    )
    await db.passwordresettoken.update(where={"id": record.id}, data={"used": True})


async def change_password(user_id: str, data: ChangePasswordRequest, db: Prisma):
    user = await db.user.find_unique(where={"id": user_id})
    if not user or not verify_password(data.current_password, user.passwordHash):
        raise HTTPException(status_code=400, detail="Current password is incorrect")

    if data.new_password != data.confirm_password:
        raise HTTPException(status_code=400, detail="Passwords do not match")

    _validate_password_strength(data.new_password)

    await db.user.update(
        where={"id": user_id},
        data={"passwordHash": hash_password(data.new_password)},
    )
