"""Serve the new local workspace using the existing learning engine."""

import argparse
import base64
import json
import logging
import mimetypes
import os
import re
import shutil
import sqlite3
from contextlib import closing
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from urllib.parse import parse_qs, quote, urlsplit

from openai import OpenAI
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from math_learning_assistant.agent import (
    ECNU_BASE_URL,
    MAX_ATTACHMENT_BYTES,
    MAX_SESSION_ATTACHMENT_BYTES,
    Attachment,
)
from math_learning_assistant.learning import execute_learning
from math_learning_assistant.library import index_pdf, pdf_limit_mb, reindex_pdf
from math_learning_assistant.router import SUPPORTED_SKILLS
from math_learning_assistant.skill_loader import SkillLoadError, load_skill
from math_learning_assistant.storage import Repository

PORT = 8510
SITE_NAME = "math-learning-workspace"
ASSETS = Path(__file__).resolve().parent / "static"
PAGE_SIZE = 24
MIB = 1024 * 1024


class RequestError(ValueError):
    """An expected request failure with a browser-safe message."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


class Form(BaseModel):
    """Reject unexpected fields and ambiguous types from the browser."""

    model_config = ConfigDict(extra="forbid", strict=True)


class CourseForm(Form):
    """Editable course name and teaching context."""

    name: str = Field(min_length=1, max_length=120)
    teacher: str = Field(default="", max_length=12000)
    syllabus: str = Field(default="", max_length=12000)


class SessionForm(Form):
    """Name of a new study session."""

    title: str = Field(min_length=1, max_length=120)


class ProgressForm(Form):
    """Position and current exercise in the selected session."""

    location: str = Field(default="", max_length=500)
    task: str = Field(default="", max_length=12000)


class ImageForm(Form):
    """One explicitly attached image."""

    name: str = Field(min_length=1, max_length=260)
    base64: str = Field(max_length=4 * ((MAX_ATTACHMENT_BYTES + 2) // 3))


class TurnForm(Form):
    """Text, attachments, and options for a single request to ChatECNU."""

    question: str = Field(default="", max_length=20000)
    skill: str | None = None
    images: list[ImageForm] = Field(default_factory=list)
    allow_supplementary: bool = False
    compare_images: bool = False
    query: str = Field(default="", max_length=1500)
    limit: int = Field(default=4, ge=3, le=5)
    refine_answer: bool = False
    help_level: str = ""


class WorkspaceRepository(Repository):
    """Provide the engine's text history without loading historical image bytes."""

    def messages(self, course_id: str, session_id: str) -> list[dict]:
        """Return the text and records used by the learning engine."""
        self.session(course_id, session_id)
        with self.connect() as db:
            rows = db.execute(
                """SELECT message_id, session_id, role, content, created_at, record,
                          json_array_length(payload) AS image_count
                   FROM messages WHERE session_id = ? ORDER BY message_id""",
                (session_id,),
            )
            return [dict(row) for row in rows]


def initialize_database(path: Path, previous: Path | None) -> WorkspaceRepository:
    """Take a consistent first-run copy and leave the previous database intact."""
    if previous and path.resolve() == previous.resolve():
        raise ValueError("新版数据库必须存放在独立路径。")
    if not path.exists() and previous and previous.is_file():
        path.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=path.parent, suffix=".sqlite3", delete=False) as f:
            temporary = Path(f.name)
        try:
            source_uri = previous.resolve().as_uri() + "?mode=ro"
            with closing(sqlite3.connect(source_uri, uri=True)) as source:
                with closing(sqlite3.connect(temporary)) as destination:
                    source.backup(destination)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
    repo = WorkspaceRepository(path)
    with repo.connect() as db:
        db.execute("PRAGMA journal_mode=WAL")
    return repo


def message_page(
    repo: Repository, course_id: str, session_id: str, before: int
) -> dict:
    """Page conversation text and logs without loading image data into JSON."""
    session = repo.session(course_id, session_id)
    with repo.connect() as db:
        rows = db.execute(
            """SELECT message_id, role, content, created_at, record,
                      json_array_length(payload) AS image_count
               FROM messages WHERE session_id = ? AND message_id < ?
               ORDER BY message_id DESC LIMIT ?""",
            (session_id, before, PAGE_SIZE + 1),
        ).fetchall()
        prior = db.execute(
            """SELECT 1 FROM messages WHERE session_id = ? AND role = 'assistant'
               AND json_extract(record, '$.primary_explained') = 1 LIMIT 1""",
            (session_id,),
        ).fetchone()
    messages = [dict(row, record=json.loads(row["record"])) for row in rows[:PAGE_SIZE]]
    return {
        "session": session,
        "messages": list(reversed(messages)),
        "has_more": len(rows) > PAGE_SIZE,
        "prior_primary": prior is not None,
    }


def run_turn(
    repo: Repository,
    root: Path,
    course_id: str,
    session_id: str,
    data: TurnForm,
    api_key: str,
    model: str,
) -> dict:
    """Validate new inputs and delegate to the unchanged four-Skill engine."""
    if len(model) > 150 or len(api_key) > 2048:
        raise ValueError("请检查令牌和模型名称。")
    if data.skill is not None and data.skill not in SUPPORTED_SKILLS:
        raise ValueError("所选学习方式不可用。")
    question = data.question.strip()
    help_prompts = {
        "hint": "只给一个提示。",
        "feedback": "检查我的思路，指出第一个关键问题。",
        "solution": "请提供完整解答。",
    }
    if data.help_level:
        if data.skill != "problem-tutoring" or data.help_level not in help_prompts:
            raise ValueError("习题帮助选项无效。")
        question = f"{question}\n本轮请求：{help_prompts[data.help_level]}".strip()
    attachments = []
    total_size = 0
    for image in data.images:
        try:
            decoded = base64.b64decode(image.base64, validate=True)
        except (ValueError, UnicodeError) as exc:
            raise ValueError("图片编码无效，请重新添加。") from exc
        total_size += len(decoded)
        if total_size > MAX_SESSION_ATTACHMENT_BYTES:
            raise ValueError("本轮图片总量不能超过 40 MiB。")
        attachments.append(Attachment(image.name, decoded, "primary_textbook"))
    with OpenAI(
        api_key=api_key, base_url=ECNU_BASE_URL, timeout=120, max_retries=1
    ) as client:
        return execute_learning(
            repo,
            root,
            client,
            model,
            course_id,
            session_id,
            question,
            attachments,
            manual_skill=data.skill,
            allow_supplementary=data.allow_supplementary and not attachments,
            compare_images=data.compare_images and bool(attachments),
            query=data.query,
            limit=data.limit,
            refine_answer=data.refine_answer,
            continuous_context=True,
        )


class WorkspaceServer(ThreadingHTTPServer):
    """Keep local HTTP configuration and serialize changes to this workspace."""

    def __init__(
        self, port: int, root: Path, path: Path, previous: Path | None
    ) -> None:
        super().__init__(("127.0.0.1", port), WorkspaceHandler)
        self.root = root
        self.write_lock = Lock()
        try:
            self.repo = initialize_database(path, previous)
        except Exception:
            self.server_close()
            raise


class WorkspaceHandler(BaseHTTPRequestHandler):
    """Route same-origin requests to the local app and its static assets."""

    server: WorkspaceServer
    timeout = 60

    def log_message(self, format: str, *args: object) -> None:
        """Keep requests, file names, and credentials out of the server log."""

    def dispatch(self) -> None:
        """Validate the loopback origin and handle a supported route."""
        try:
            self.check_origin()
            url = urlsplit(self.path)
            method = self.command if self.command != "HEAD" else "GET"
            if url.path.startswith("/api/"):
                path = url.path.removeprefix("/api/").strip("/").split("/")
                query = parse_qs(url.query, max_num_fields=12)
                if method == "GET":
                    self.read_api(path, query)
                else:
                    self.change_api(method, path, query)
            elif method == "GET":
                self.static_file(url.path)
            else:
                raise RequestError(404, "找不到该页面。")
        except RequestError as exc:
            self.send_json({"error": str(exc)}, exc.status)
        except ValidationError:
            self.send_json({"error": "表单内容无效，或超出允许的长度。"}, 400)
        except (ValueError, UnicodeError) as exc:
            self.send_json({"error": str(exc)}, 400)
        except (BrokenPipeError, ConnectionResetError):
            return
        except TimeoutError:
            self.send_json({"error": "接收文件超时，请重试。"}, 408)
        except Exception as exc:
            logging.error("Workspace request failed: %s", type(exc).__name__)
            self.send_json({"error": "操作未完成，请重试。"}, 500)

    do_GET = do_HEAD = do_POST = do_PUT = do_DELETE = dispatch

    def check_origin(self) -> None:
        """Reject nonlocal hosts and cross-origin requests to the workspace."""
        port = self.server.server_port
        host = self.headers.get("Host", "").lower()
        if host not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            raise RequestError(403, "请通过本机启动入口访问。")
        origin = self.headers.get("Origin")
        if origin is not None and origin != f"http://{host}":
            raise RequestError(403, "请在学习助手页面内操作。")
        if (
            self.command not in {"GET", "HEAD"}
            and self.headers.get("X-MLA-Request") != "1"
        ):
            raise RequestError(403, "此操作需要在学习助手页面内发起。")

    def reply(
        self,
        status: int,
        mime: str,
        size: int,
        *,
        headers: dict[str, str] | None = None,
        cache: str = "no-store",
    ) -> None:
        """Write the common response headers for a local browser request."""
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(size))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Cache-Control", cache)
        if mime.startswith("text/html"):
            self.send_header(
                "Content-Security-Policy",
                "default-src 'self'; script-src 'self'; "
                "style-src 'self' 'unsafe-inline'; "
                "img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; "
                "form-action 'self'; frame-ancestors 'none'",
            )
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()

    def send_json(self, data: dict, status: int = HTTPStatus.OK) -> None:
        """Return a JSON API response without allowing browser caching."""
        body = json.dumps(data, ensure_ascii=False).encode()
        try:
            self.reply(status, "application/json; charset=utf-8", len(body))
            if self.command != "HEAD":
                self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def read_body(self, max_bytes: int) -> bytes:
        """Enforce finite upload sizes before reading the request."""
        length = self.headers.get("Content-Length", "")
        if not length.isdecimal() or len(length) > 12:
            raise RequestError(411, "无法读取上传大小。")
        size = int(length)
        if size > max_bytes:
            raise RequestError(413, f"上传内容超过 {max_bytes // MIB} MiB。")
        if not size:
            raise ValueError("上传内容不能为空。")
        data = self.rfile.read(size)
        if len(data) != size:
            raise ValueError("上传中断，请重试。")
        return data

    def read_form[T: Form](self, schema: type[T], max_bytes: int = 128 * 1024) -> T:
        """Parse a JSON form using its constrained field types."""
        if self.headers.get_content_type() != "application/json":
            raise RequestError(415, "表单格式无效。")
        return schema.model_validate_json(self.read_body(max_bytes))

    def static_file(self, path: str) -> None:
        """Serve only the dedicated static directory."""
        if path == "/":
            file = ASSETS / "index.html"
        elif path.startswith("/assets/"):
            file = (ASSETS / path.removeprefix("/assets/")).resolve()
        else:
            raise RequestError(404, "找不到该页面。")
        if not file.is_relative_to(ASSETS) or not file.is_file():
            raise RequestError(404, "找不到该文件。")
        mime = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
        if file.suffix == ".js":
            mime = "text/javascript"
        if mime.startswith("text/"):
            mime += "; charset=utf-8"
        caching = (
            "public, max-age=86400"
            if (ASSETS / "vendor") in file.parents
            else "no-cache"
        )
        self.reply(200, mime, file.stat().st_size, cache=caching)
        if self.command != "HEAD":
            with file.open("rb") as source:
                shutil.copyfileobj(source, self.wfile)

    def read_api(self, path: list[str], query: dict[str, list[str]]) -> None:
        """Read API state and scope binary files to the selected course."""
        repo = self.server.repo
        match path:
            case ["health"]:
                self.send_json({"app": SITE_NAME, "ready": True})
            case ["workspace"]:
                skills = {}
                for name in SUPPORTED_SKILLS:
                    try:
                        load_skill(self.server.root, name)
                    except SkillLoadError:
                        skills[name] = False
                    else:
                        skills[name] = True
                self.send_json(
                    {
                        "courses": repo.courses(),
                        "model": os.getenv("ECNU_MODEL", "ecnu-max"),
                        "environment_token": bool(
                            os.getenv("ECNU_API_KEY", "").strip()
                        ),
                        "pdf_limit": pdf_limit_mb(),
                        "skills": skills,
                    }
                )
            case ["courses", course_id]:
                course = repo.course(course_id)
                self.send_json(
                    {
                        "course": dict(
                            course, course_context=json.loads(course["course_context"])
                        ),
                        "sessions": repo.sessions(course_id),
                        "materials": repo.materials(course_id),
                    }
                )
            case ["courses", course_id, "sessions", session_id]:
                before = int(query.get("before", [str(2**63 - 1)])[0])
                if not 0 < before < 2**63:
                    raise ValueError("会话位置无效。")
                self.send_json(message_page(repo, course_id, session_id, before))
            case ["courses", course_id, "materials", material_id, "file"]:
                self.read_pdf(course_id, material_id)
            case ["courses", course_id, "sessions", session_id, "images", msg, num]:
                self.read_image(course_id, session_id, int(msg), int(num))
            case _:
                raise RequestError(404, "找不到该资源。")

    def change_api(
        self, method: str, path: list[str], query: dict[str, list[str]]
    ) -> None:
        """Commit each write in order, including when two tabs are open."""
        lock = self.server.write_lock
        if not lock.acquire(blocking=False):
            raise RequestError(409, "另一项操作正在进行，请稍后重试。")
        try:
            result = self.write_api(method, path, query)
        finally:
            lock.release()
        self.send_json(result)

    def write_api(
        self, method: str, path: list[str], query: dict[str, list[str]]
    ) -> dict:
        """Dispatch the operations exposed by the learning interface."""
        repo = self.server.repo
        match (method, path):
            case ("POST", ["courses"]):
                data = self.read_form(CourseForm)
                return {"course_id": repo.create_course(data.name)}
            case ("PUT", ["courses", course_id]):
                data = self.read_form(CourseForm)
                context = json.loads(repo.course(course_id)["course_context"])
                context.update(
                    teacher_instructions=data.teacher, syllabus=data.syllabus
                )
                repo.update_course(course_id, data.name, context)
            case ("DELETE", ["courses", course_id]):
                repo.delete_course(course_id)
            case ("POST", ["courses", course_id, "sessions"]):
                data = self.read_form(SessionForm)
                return {"session_id": repo.create_session(course_id, data.title)}
            case ("PUT", ["courses", course_id, "sessions", session_id]):
                data = self.read_form(ProgressForm)
                repo.set_learning_state(course_id, session_id, data.location, data.task)
            case ("DELETE", ["courses", course_id, "sessions", session_id, "messages"]):
                repo.clear_session(course_id, session_id)
            case ("POST", ["courses", course_id, "sessions", session_id, "messages"]):
                repo.session(course_id, session_id)
                key = self.headers.get("X-ECNU-Key", "").strip()
                key = key or os.getenv("ECNU_API_KEY", "").strip()
                if not key:
                    raise RequestError(401, "请先在模型连接中填写 ChatECNU 令牌。")
                model = self.headers.get("X-ECNU-Model", "").strip()
                model = model or os.getenv("ECNU_MODEL", "ecnu-max")
                data = self.read_form(TurnForm, 56 * MIB)
                run_turn(
                    repo, self.server.root, course_id, session_id, data, key, model
                )
                return message_page(repo, course_id, session_id, 2**63 - 1)
            case ("POST", ["courses", course_id, "materials"]):
                repo.course(course_id)
                if self.headers.get_content_type() != "application/pdf":
                    raise RequestError(415, "请选择 PDF 文件。")
                filename = query.get("filename", [""])[0]
                role = query.get("role", [""])[0]
                title = query.get("title", [""])[0].strip() or filename
                if len(title) > 260 or len(filename) > 260:
                    raise ValueError("材料名称过长。")
                data = self.read_body(pdf_limit_mb() * MIB)
                material_id, created = index_pdf(
                    repo, course_id, title, role, filename, data
                )
                return {"material_id": material_id, "created": created}
            case ("POST", ["courses", course_id, "materials", material_id, "retry"]):
                reindex_pdf(repo, course_id, material_id)
            case ("DELETE", ["courses", course_id, "materials", material_id]):
                repo.remove_material(course_id, material_id)
            case _:
                raise RequestError(404, "不支持该操作。")
        return {"ok": True}

    def read_image(
        self, course_id: str, session_id: str, message: int, number: int
    ) -> None:
        """Read one historical attachment from the active session only."""
        if not 0 <= number < 2**31 or not 0 < message < 2**63:
            raise RequestError(404, "找不到该图片。")
        repo = self.server.repo
        repo.session(course_id, session_id)
        with repo.connect() as db:
            row = db.execute(
                """SELECT json_extract(payload, ?) FROM messages
                   WHERE session_id = ? AND message_id = ? AND role = 'user'""",
                (f"$[{number}].image_url", session_id, message),
            ).fetchone()
        url = row[0] if row else None
        header, _, encoded = (url or "").partition(",")
        if header not in {
            "data:image/png;base64",
            "data:image/jpeg;base64",
            "data:image/webp;base64",
        }:
            raise RequestError(404, "找不到该图片。")
        data = base64.b64decode(encoded, validate=True)
        self.reply(200, header[5:].split(";")[0], len(data))
        if self.command != "HEAD":
            self.wfile.write(data)

    def read_pdf(self, course_id: str, material_id: str) -> None:
        """Stream the requested byte range to the browser's PDF viewer."""
        with self.server.repo.connect() as db:
            db.execute("BEGIN")
            row = db.execute(
                """SELECT rowid, length(pdf_data) AS size, original_filename
                   FROM materials WHERE course_id = ? AND material_id = ?""",
                (course_id, material_id),
            ).fetchone()
            if row is None:
                raise RequestError(404, "找不到该 PDF。")
            size = row["size"]
            byte_range = self.headers.get("Range")
            first, last = 0, size - 1
            headers = {
                "Accept-Ranges": "bytes",
                "Content-Disposition": "inline; filename*=UTF-8''"
                + quote(row["original_filename"], safe=""),
            }
            if byte_range:
                match = re.fullmatch(r"bytes=(\d{0,12})-(\d{0,12})", byte_range)
                if match and match[1]:
                    first = int(match[1])
                    last = min(int(match[2]), last) if match[2] else last
                elif match and match[2]:
                    first = max(0, size - int(match[2]))
                if not match or not any(match.groups()) or first > last:
                    headers["Content-Range"] = f"bytes */{size}"
                    self.reply(416, "application/pdf", 0, headers=headers)
                    return
                headers["Content-Range"] = f"bytes {first}-{last}/{size}"
            remaining = last - first + 1
            self.reply(
                206 if byte_range else 200,
                "application/pdf",
                remaining,
                headers=headers,
            )
            if self.command == "HEAD":
                return
            with db.blobopen(
                "materials", "pdf_data", row["rowid"], readonly=True
            ) as pdf:
                pdf.seek(first)
                while remaining:
                    chunk = pdf.read(min(remaining, 128 * 1024))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)


def main() -> None:
    """Start a loopback-only site on its own port and database."""
    folder = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=PORT)
    parser.add_argument("--project-root", type=Path, default=folder.parent)
    parser.add_argument("--db", type=Path, default=folder / "data/learning.sqlite3")
    parser.add_argument(
        "--empty", action="store_true", help="Skip the first-run import"
    )
    args = parser.parse_args()
    legacy = Path(os.getenv("MLA_DB_PATH", args.project_root / "data/learning.sqlite3"))
    if args.db.resolve() == legacy.resolve():
        parser.error("Use a separate database for the new site.")
    with WorkspaceServer(
        args.port, args.project_root, args.db, None if args.empty else legacy
    ) as server:
        print(f"Local: http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
