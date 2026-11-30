"""SQLite persistence with course-scoped access and cascading cleanup."""

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator
from uuid import uuid4

ROLES = ("primary_textbook", "supplementary_textbook", "teacher_material")


def now() -> str:
    """Return an unambiguous persisted timestamp."""
    return datetime.now(timezone.utc).isoformat()


class Repository:
    """Own local database operations; all child reads require a course ID."""

    def __init__(self, path: Path) -> None:
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS courses (
                    course_id TEXT PRIMARY KEY, course_name TEXT NOT NULL,
                    course_context TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT
                    NULL);
                CREATE TABLE IF NOT EXISTS materials (
                    material_id TEXT PRIMARY KEY, course_id TEXT NOT NULL
                      REFERENCES courses(course_id) ON DELETE CASCADE,
                    title TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN
                      ('primary_textbook','supplementary_textbook','teacher_material')),
                    original_filename TEXT NOT NULL, openai_file_id TEXT,
                    vector_store_id TEXT, indexing_status TEXT NOT NULL,
                    created_at TEXT NOT NULL, content_hash TEXT NOT NULL,
                    pdf_data BLOB NOT NULL, error TEXT NOT NULL DEFAULT '',
                    page_count INTEGER NOT NULL DEFAULT 0,
                    empty_pages INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(course_id, role, content_hash));
                CREATE TABLE IF NOT EXISTS sessions (
                    session_id TEXT PRIMARY KEY, course_id TEXT NOT NULL
                      REFERENCES courses(course_id) ON DELETE CASCADE,
                    session_title TEXT NOT NULL, conversation_id TEXT,
                    current_location TEXT NOT NULL DEFAULT '',
                    current_task TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS messages (
                    message_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE
                    CASCADE,
                    role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL,
                    payload TEXT NOT NULL DEFAULT '[]', record TEXT NOT NULL DEFAULT
                    '{}');
                CREATE TABLE IF NOT EXISTS chunks (
                    chunk_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    material_id TEXT NOT NULL REFERENCES materials(material_id) ON
                    DELETE CASCADE,
                    page INTEGER NOT NULL, content TEXT NOT NULL);
                CREATE VIRTUAL TABLE IF NOT EXISTS chunk_search USING fts5(tokens);
                CREATE TRIGGER IF NOT EXISTS delete_chunk_search AFTER DELETE ON chunks
                BEGIN DELETE FROM chunk_search WHERE rowid=old.chunk_id; END;
                CREATE INDEX IF NOT EXISTS material_course ON materials(course_id);
                CREATE INDEX IF NOT EXISTS session_course ON sessions(course_id);
                CREATE INDEX IF NOT EXISTS message_session ON messages(session_id);
            """)

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        """Open a transaction with foreign-key enforcement enabled."""
        db = sqlite3.connect(self.path, timeout=20)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        try:
            with db:
                yield db
        finally:
            db.close()

    def courses(self) -> list[dict]:
        """List local courses."""
        with self.connect() as db:
            return [
                dict(r) for r in db.execute("SELECT * FROM courses ORDER BY created_at")
            ]

    def create_course(self, name: str) -> str:
        """Create a named course."""
        if not name.strip():
            raise ValueError("课程名称不能为空。")
        identity = uuid4().hex
        with self.connect() as db:
            db.execute(
                "INSERT INTO courses VALUES (?,?,?,?)",
                (identity, name.strip(), "{}", now()),
            )
        return identity

    def course(self, course_id: str) -> dict:
        """Get a course or fail without substituting another course."""
        with self.connect() as db:
            row = db.execute(
                "SELECT * FROM courses WHERE course_id=?", (course_id,)
            ).fetchone()
        if row is None:
            raise ValueError("课程不存在。")
        return dict(row)

    def update_course(self, course_id: str, name: str, context: dict) -> None:
        """Rename a course and save its independent configuration."""
        self.course(course_id)
        if not name.strip():
            raise ValueError("课程名称不能为空。")
        with self.connect() as db:
            db.execute(
                "UPDATE courses SET course_name=?, course_context=? WHERE course_id=?",
                (name.strip(), json.dumps(context, ensure_ascii=False), course_id),
            )

    def delete_course(self, course_id: str) -> None:
        """Delete a course and cascade only its dependent records and index entries."""
        with self.connect() as db:
            db.execute("DELETE FROM courses WHERE course_id=?", (course_id,))

    def sessions(self, course_id: str) -> list[dict]:
        """List sessions belonging to one course."""
        with self.connect() as db:
            return [
                dict(r)
                for r in db.execute(
                    "SELECT * FROM sessions WHERE course_id=? ORDER BY created_at",
                    (course_id,),
                )
            ]

    def create_session(self, course_id: str, title: str) -> str:
        """Create a separate conversation within a course."""
        self.course(course_id)
        if not title.strip():
            raise ValueError("会话名称不能为空。")
        identity = uuid4().hex
        with self.connect() as db:
            db.execute(
                "INSERT INTO sessions "
                "(session_id,course_id,session_title,created_at,updated_at)"
                " VALUES (?,?,?,?,?)",
                (identity, course_id, title.strip(), now(), now()),
            )
        return identity

    def session(self, course_id: str, session_id: str) -> dict:
        """Validate course membership before any conversation access."""
        with self.connect() as db:
            row = db.execute(
                "SELECT * FROM sessions WHERE course_id=? AND session_id=?",
                (course_id, session_id),
            ).fetchone()
        if row is None:
            raise ValueError("会话不属于当前课程。")
        return dict(row)

    def set_learning_state(
        self, course_id: str, session_id: str, location: str, task: str
    ) -> None:
        """Save learning state scoped to a session."""
        self.session(course_id, session_id)
        with self.connect() as db:
            db.execute(
                "UPDATE sessions SET "
                "current_location=?,current_task=?,updated_at=? WHERE "
                "session_id=? AND course_id=?",
                (location, task, now(), session_id, course_id),
            )

    def messages(self, course_id: str, session_id: str) -> list[dict]:
        """Read only the selected course's selected conversation."""
        self.session(course_id, session_id)
        with self.connect() as db:
            return [
                dict(r)
                for r in db.execute(
                    "SELECT * FROM messages WHERE session_id=? ORDER BY message_id",
                    (session_id,),
                )
            ]

    def save_turn(
        self,
        course_id: str,
        session_id: str,
        question: str,
        answer: str,
        payload: list,
        record: dict,
    ) -> None:
        """Commit both messages atomically after successful processing."""
        self.session(course_id, session_id)
        with self.connect() as db:
            for role, content, parts, log in [
                ("user", question, payload, {}),
                ("assistant", answer, [], record),
            ]:
                db.execute(
                    "INSERT INTO messages "
                    "(session_id,role,content,created_at,payload,record) "
                    "VALUES (?,?,?,?,?,?)",
                    (
                        session_id,
                        role,
                        content,
                        now(),
                        json.dumps(parts),
                        json.dumps(log, ensure_ascii=False),
                    ),
                )
            db.execute(
                "UPDATE sessions SET updated_at=? WHERE session_id=?",
                (now(), session_id),
            )

    def clear_session(self, course_id: str, session_id: str) -> None:
        """Clear this conversation and its learning state."""
        self.session(course_id, session_id)
        with self.connect() as db:
            db.execute("DELETE FROM messages WHERE session_id=?", (session_id,))
            db.execute(
                "UPDATE sessions SET "
                "current_location='',current_task='',updated_at=? WHERE "
                "session_id=?",
                (now(), session_id),
            )

    def materials(self, course_id: str) -> list[dict]:
        """List metadata without reading PDF bytes."""
        with self.connect() as db:
            return [
                dict(r)
                for r in db.execute(
                    "SELECT "
                    "material_id,course_id,title,role,original_filename,indexin"
                    "g_status,error,page_count,empty_pages FROM materials "
                    "WHERE course_id=? ORDER BY created_at",
                    (course_id,),
                )
            ]

    def remove_material(self, course_id: str, material_id: str) -> None:
        "Delete only a material owned by the active course,"
        "including search chunks."
        with self.connect() as db:
            db.execute(
                "DELETE FROM materials WHERE course_id=? AND material_id=?",
                (course_id, material_id),
            )
