from __future__ import annotations

from conftest import DEMO_EMAILS, DEVELOPER_PASSWORD, login, register, unique_email

from app.database import SessionLocal
from app.models import AuditLog


def test_audit_entries_are_append_only():
    with SessionLocal() as db:
        entry = db.query(AuditLog).first()
        if entry is None:
            entry = AuditLog(action="test.append_only")
            db.add(entry)
            db.commit()
        entry.action = "tampered"
        try:
            db.commit()
        except ValueError as exc:
            assert "append-only" in str(exc)
            db.rollback()
        else:
            raise AssertionError("audit update should have been blocked")

        db.delete(entry)
        try:
            db.commit()
        except ValueError as exc:
            assert "append-only" in str(exc)
            db.rollback()
        else:
            raise AssertionError("audit delete should have been blocked")


def test_audit_records_auth_events(client):
    email = unique_email("audit")
    register(client, email)
    login(client, email, "Wrong-Password!123")

    dev_response, dev = login(client, DEMO_EMAILS["developer"], DEVELOPER_PASSWORD)
    assert dev_response.status_code == 200
    rows = client.get(
        "/api/audit", headers=dev, params={"actor_email": email, "outcome": "failure"}
    ).json()
    actions = [row["action"] for row in rows]
    assert "auth.login.failure" in actions
    assert all(row["actor_email"] == email for row in rows)
    assert all(row["ip_address"] for row in rows)

    viewed = client.get(
        "/api/audit", headers=dev, params={"action": "audit.viewed"}
    ).json()
    assert len(viewed) >= 1
