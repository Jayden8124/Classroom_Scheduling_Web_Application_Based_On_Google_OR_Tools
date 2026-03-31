from datetime import datetime, timezone

from fastapi import APIRouter, Cookie, Depends, HTTPException, Response
from prisma import Prisma

from app.dependencies import get_current_user, get_db
from app.schemas.auth import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    MessageResponse,
    RegisterRequest,
    ResetPasswordRequest,
    TokenResponse,
)
from app.schemas.user import UserResponse
from app.services import auth_service

router = APIRouter(prefix="/auth", tags=["auth"])

REFRESH_COOKIE_NAME = "refresh_token"


def _set_refresh_cookie(response: Response, token: str, expires: datetime):
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=token,
        httponly=True,
        secure=False,        # Set to True in production (HTTPS)
        samesite="lax",
        expires=expires,
        path="/auth",
    )


def _clear_refresh_cookie(response: Response):
    response.delete_cookie(key=REFRESH_COOKIE_NAME, path="/auth")


@router.post("/register", response_model=UserResponse, status_code=201)
async def register(data: RegisterRequest, db: Prisma = Depends(get_db)):
    user = await auth_service.register_user(data, db)
    return _to_user_response(user)


@router.post("/login")
async def login(
    data: LoginRequest,
    response: Response,
    db: Prisma = Depends(get_db),
):
    user, access_token, refresh_token, expires_at = await auth_service.login_user(data, db)
    _set_refresh_cookie(response, refresh_token, expires_at)
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": _to_user_response(user),
    }


@router.post("/refresh", response_model=TokenResponse)
async def refresh(
    response: Response,
    refresh_token: str | None = Cookie(default=None, alias=REFRESH_COOKIE_NAME),
    db: Prisma = Depends(get_db),
):
    if not refresh_token:
        raise HTTPException(status_code=401, detail="Refresh token missing")

    new_access, new_refresh, new_expires = await auth_service.refresh_tokens(refresh_token, db)
    _set_refresh_cookie(response, new_refresh, new_expires)
    return TokenResponse(access_token=new_access)


@router.post("/logout", response_model=MessageResponse)
async def logout(
    response: Response,
    refresh_token: str | None = Cookie(default=None, alias=REFRESH_COOKIE_NAME),
    db: Prisma = Depends(get_db),
):
    await auth_service.logout_user(refresh_token, db)
    _clear_refresh_cookie(response)
    return MessageResponse(message="Logged out successfully")


@router.post("/forgot-password", response_model=MessageResponse)
async def forgot_password(data: ForgotPasswordRequest, db: Prisma = Depends(get_db)):
    token, email = await auth_service.forgot_password(data, db)

    # In production, send email instead of returning the token.
    # The token is returned here for development/testing purposes.
    if token:
        return MessageResponse(
            message=f"Password reset link sent. (DEV token: {token})"
        )
    return MessageResponse(message="If the email exists, a reset link has been sent.")


@router.post("/reset-password", response_model=MessageResponse)
async def reset_password(data: ResetPasswordRequest, db: Prisma = Depends(get_db)):
    await auth_service.reset_password(data, db)
    return MessageResponse(message="Password reset successfully")


@router.post("/change-password", response_model=MessageResponse)
async def change_password(
    data: ChangePasswordRequest,
    current_user=Depends(get_current_user),
    db: Prisma = Depends(get_db),
):
    await auth_service.change_password(current_user.id, data, db)
    return MessageResponse(message="Password changed successfully")


def _to_user_response(user) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "title": user.title,
        "first_name": user.firstName,
        "last_name": user.lastName,
        "department": user.department,
        "program": user.program,
        "role": user.role if isinstance(user.role, str) else user.role.value,
        "avatar_url": user.avatarUrl,
        "created_at": user.createdAt,
    }
