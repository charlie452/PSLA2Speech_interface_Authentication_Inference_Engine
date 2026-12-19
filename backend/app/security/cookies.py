from __future__ import annotations

import hmac

from fastapi import Request, Response

from ..config import get_settings

REFRESH_COOKIE = "psl2s_refresh"
CSRF_COOKIE = "psl2s_csrf"
REFRESH_PATH = "/api/auth"


def _cookie_kwargs(max_age: int | None = None) -> dict:
    settings = get_settings()
    kwargs: dict = {
        "httponly": True,
        "secure": settings.cookie_secure,
        "samesite": settings.cookie_samesite,
        "domain": settings.cookie_domain,
        "path": REFRESH_PATH,
    }
    if max_age is not None:
        kwargs["max_age"] = max_age
    return kwargs


def set_refresh_cookie(response: Response, raw_token: str, max_age: int) -> None:
    response.set_cookie(REFRESH_COOKIE, raw_token, **_cookie_kwargs(max_age))


def set_csrf_cookie(response: Response, token: str, max_age: int) -> None:
    settings = get_settings()
    response.set_cookie(
        CSRF_COOKIE,
        token,
        httponly=False,  # the SPA must read this value and echo it in a header
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        domain=settings.cookie_domain,
        path="/",
        max_age=max_age,
    )


def clear_auth_cookies(response: Response) -> None:
    response.delete_cookie(REFRESH_COOKIE, path=REFRESH_PATH)
    response.delete_cookie(CSRF_COOKIE, path="/")


def verify_csrf(request: Request) -> bool:
    cookie = request.cookies.get(CSRF_COOKIE)
    header = request.headers.get("x-csrf-token")
    if not cookie or not header:
        return False
    return hmac.compare_digest(cookie, header)
