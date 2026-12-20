from __future__ import annotations

from collections.abc import Generator

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import get_settings

def _normalize_database_url(url: str) -> str:
    """Use the psycopg 3 driver for hosted Postgres URLs (e.g. Neon on Vercel)."""
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url[len("postgres://") :]
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url[len("postgresql://") :]
    return url


settings = get_settings()
database_url = _normalize_database_url(settings.database_url)
is_sqlite = database_url.startswith("sqlite")
connect_args: dict[str, object] = {"check_same_thread": False} if is_sqlite else {}
if database_url.startswith("postgresql"):
    # Transaction-mode poolers (Neon/PgBouncer) are incompatible with
    # psycopg's automatic server-side prepared statements.
    connect_args["prepare_threshold"] = None
engine = create_engine(database_url, connect_args=connect_args, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


if is_sqlite:

    @event.listens_for(engine, "connect")
    def _enable_sqlite_foreign_keys(dbapi_connection, _record) -> None:  # type: ignore[no-untyped-def]
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


class Base(DeclarativeBase):
    pass


def apply_lightweight_migrations(target_engine) -> None:  # type: ignore[no-untyped-def]
    """Additive SQLite migrations so databases created by an earlier build keep working."""
    if target_engine.dialect.name != "sqlite":
        return
    with target_engine.begin() as conn:
        columns = {
            row[1]
            for row in conn.exec_driver_sql("PRAGMA table_info(vocabulary_entries)").fetchall()
        }
        if not columns:
            return
        additions = {
            "roman_text": "TEXT",
            "english_text": "TEXT",
            "quick_talk_rank": "INTEGER",
        }
        for name, ddl in additions.items():
            if name not in columns:
                conn.exec_driver_sql(f"ALTER TABLE vocabulary_entries ADD COLUMN {name} {ddl}")


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
