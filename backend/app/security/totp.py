from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import time

import pyotp
from cryptography.fernet import Fernet, InvalidToken

from ..config import get_settings


class TotpError(Exception):
    pass


def _fernet() -> Fernet:
    settings = get_settings()
    material = settings.totp_encryption_key or settings.secret_key
    digest = hashlib.sha256(("totp:" + material).encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def generate_secret() -> str:
    return pyotp.random_base32()


def encrypt_secret(secret: str) -> str:
    return _fernet().encrypt(secret.encode("utf-8")).decode("ascii")


def decrypt_secret(encrypted: str) -> str:
    try:
        return _fernet().decrypt(encrypted.encode("ascii")).decode("utf-8")
    except (InvalidToken, ValueError) as exc:
        raise TotpError("Stored TOTP secret cannot be decrypted") from exc


def provisioning_uri(secret: str, email: str) -> str:
    settings = get_settings()
    return pyotp.TOTP(secret).provisioning_uri(name=email, issuer_name=settings.totp_issuer)


def current_step(offset: int = 0) -> int:
    return int(time.time()) // 30 + offset


def verify_code(secret: str, code: str, last_step: int = 0) -> int:
    """Verify a TOTP code and return its time step.

    ``last_step`` provides replay protection: a code from a step that has
    already been accepted is rejected even inside the validity window.
    """
    code = code.strip().replace(" ", "")
    if not code.isdigit() or len(code) != 6:
        raise TotpError("Enter the 6-digit code from your authenticator app")
    totp = pyotp.TOTP(secret)
    for offset in (-1, 0, 1):
        step = current_step(offset)
        if hmac.compare_digest(totp.at(step * 30), code):
            if step <= last_step:
                raise TotpError("This code was already used. Wait for the next code.")
            return step
    raise TotpError("That code is not valid. Check your authenticator and try again.")


_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no ambiguous 0/O/1/I


def generate_recovery_codes(count: int = 8) -> list[str]:
    codes: list[str] = []
    for _ in range(count):
        raw = "".join(secrets.choice(_ALPHABET) for _ in range(10))
        codes.append(f"{raw[:5]}-{raw[5:]}")
    return codes


def hash_recovery_code(code: str) -> str:
    normalized = code.replace("-", "").replace(" ", "").upper()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()
