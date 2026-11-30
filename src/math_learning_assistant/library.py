"""Local PDF extraction and role-scoped SQLite FTS5 retrieval."""

import hashlib
import io
import os
import re
from uuid import uuid4

from pypdf import PdfReader

from math_learning_assistant.storage import ROLES, Repository, now


def pdf_limit_mb() -> int:
    """Return the configurable PDF limit shared by upload and extraction."""
    raw = os.getenv("MLA_MAX_PDF_MB", "500")
    try:
        limit = int(raw)
    except ValueError as exc:
        raise ValueError("MLA_MAX_PDF_MB 必须是正整数。") from exc
    if limit <= 0:
        raise ValueError("MLA_MAX_PDF_MB 必须是正整数。")
    return limit


def search_tokens(text: str) -> list[str]:
    """Tokenize Latin words and Chinese bigrams for lexical full-text search."""
    tokens = []
    for word in re.findall(r"[a-zA-Z0-9]+|[\u4e00-\u9fff]+", text.lower()):
        if re.fullmatch(r"[\u4e00-\u9fff]+", word):
            tokens.extend(word[i : i + 2] for i in range(max(1, len(word) - 1)))
        else:
            tokens.append(word)
    return list(dict.fromkeys(tokens))


def extract_pages(data: bytes) -> list[str]:
    """Extract selectable text; reject unreadable/encrypted/oversized documents."""
    if not data.startswith(b"%PDF-") or len(data) > pdf_limit_mb() * 1024 * 1024:
        raise ValueError(f"请上传有效 PDF，大小不超过 {pdf_limit_mb()} MiB。")
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise ValueError("请先解密 PDF 后再上传。")
        if len(reader.pages) > 2000:
            raise ValueError("PDF 超过 2000 页，请按卷或章节拆分。")
        pages = []
        for page in reader.pages:
            stream = page.get_contents()
            if stream and len(stream.get_data()) > 20 * 1024 * 1024:
                raise ValueError("PDF 单页内容过大，请拆分或优化文件。")
            pages.append(page.extract_text() or "")
        if not any(text.strip() for text in pages):
            raise ValueError(
                "没有可提取的文字，可能是扫描版；请先 OCR 或使用页面图片。"
            )
        return pages
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"PDF 解析失败（{type(exc).__name__}），请检查文件。") from exc


def index_pdf(
    repo: Repository, course_id: str, title: str, role: str, filename: str, data: bytes
) -> tuple[str, bool]:
    """Persist and index each PDF once per course and role; record failures."""
    repo.course(course_id)
    if role not in ROLES or not title.strip() or not filename.lower().endswith(".pdf"):
        raise ValueError("教材名称、角色或 PDF 文件名无效。")
    if not data or len(data) > pdf_limit_mb() * 1024 * 1024:
        raise ValueError(f"PDF 不能为空或超过 {pdf_limit_mb()} MiB。")
    digest = hashlib.sha256(data).hexdigest()
    with repo.connect() as db:
        existing = db.execute(
            "SELECT material_id FROM materials WHERE course_id=? AND "
            "role=? AND content_hash=?",
            (course_id, role, digest),
        ).fetchone()
        if existing:
            return existing[0], False
        identity = uuid4().hex
        db.execute(
            "INSERT INTO materials "
            "(material_id,course_id,title,role,original_filename,indexi"
            "ng_status,created_at,content_hash,pdf_data) VALUES "
            "(?,?,?,?,?,?,?,?,?)",
            (
                identity,
                course_id,
                title.strip(),
                role,
                filename,
                "indexing",
                now(),
                digest,
                data,
            ),
        )
    reindex_pdf(repo, course_id, identity)
    return identity, True


def reindex_pdf(repo: Repository, course_id: str, material_id: str) -> None:
    """Retry an interrupted/failed indexing operation without reuploading."""
    with repo.connect() as db:
        row = db.execute(
            "SELECT pdf_data FROM materials WHERE course_id=? AND material_id=?",
            (course_id, material_id),
        ).fetchone()
        if row is None:
            raise ValueError("材料不属于当前课程。")
        db.execute(
            "UPDATE materials SET indexing_status='indexing',error='' "
            "WHERE material_id=?",
            (material_id,),
        )
    try:
        pages = extract_pages(row[0])
        with repo.connect() as db:
            db.execute("DELETE FROM chunks WHERE material_id=?", (material_id,))
            for number, content in enumerate(pages, 1):
                for start in range(0, len(content), 1800):
                    chunk = content[start : start + 2200].strip()
                    if not chunk:
                        continue
                    cursor = db.execute(
                        "INSERT INTO chunks(material_id,page,content) VALUES (?,?,?)",
                        (material_id, number, chunk),
                    )
                    db.execute(
                        "INSERT INTO chunk_search(rowid,tokens) VALUES (?,?)",
                        (cursor.lastrowid, " ".join(search_tokens(chunk))),
                    )
            db.execute(
                "UPDATE materials SET "
                "indexing_status='ready',page_count=?,empty_pages=? WHERE "
                "material_id=?",
                (len(pages), sum(not x.strip() for x in pages), material_id),
            )
    except ValueError as exc:
        with repo.connect() as db:
            db.execute(
                "UPDATE materials SET indexing_status='failed',error=? "
                "WHERE material_id=?",
                (str(exc), material_id),
            )
        raise


def search(
    repo: Repository, course_id: str, role: str, query: str, limit: int = 4
) -> list[dict]:
    """Search only ready material of one explicitly selected course and role."""
    if role not in ROLES or not 1 <= limit <= 10:
        raise ValueError("检索角色或结果数无效。")
    tokens = search_tokens(query)[:64]
    if not tokens:
        return []
    expression = " OR ".join('"' + token + '"' for token in tokens)
    with repo.connect() as db:
        rows = db.execute(
            """SELECT c.chunk_id,c.page,c.content,m.material_id,m.title,
                            m.original_filename,m.role,bm25(chunk_search) AS score
                            FROM chunk_search JOIN chunks c ON
                            c.chunk_id=chunk_search.rowid
                            JOIN materials m ON m.material_id=c.material_id
                            WHERE chunk_search MATCH ? AND m.course_id=? AND m.role=?
                            AND m.indexing_status='ready' ORDER BY score LIMIT ?""",
            (expression, course_id, role, limit),
        ).fetchall()
    return [dict(row) for row in rows]


def retrieve(
    repo: Repository,
    course_id: str,
    query: str,
    limit: int,
    allow_supplementary: bool,
    prior_primary: bool,
) -> tuple[list[dict], list[dict]]:
    """Enforce source priority in application code before each search."""
    hits, logs = [], []
    for role in ("teacher_material", "primary_textbook"):
        found = search(repo, course_id, role, query, limit)
        logs.append({"role": role, "query": query, "matches": len(found)})
        hits.extend(found)
        if found:
            break
    if allow_supplementary:
        if not prior_primary:
            raise ValueError("请先完成主教材解释，再授权补充教材。")
        found = search(repo, course_id, "supplementary_textbook", query, limit)
        logs.append(
            {"role": "supplementary_textbook", "query": query, "matches": len(found)}
        )
        hits.extend(found)
    return hits, logs
