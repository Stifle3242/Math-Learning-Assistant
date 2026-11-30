"""Integration checks for migration and the new site's real HTTP entry points."""

import base64
import io
import json
import re
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread
from types import SimpleNamespace
from urllib.parse import urlencode

import pytest
import server
from PIL import Image
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

import math_learning_assistant
from math_learning_assistant.continuity import TEXT_BUDGET, session_context
from math_learning_assistant.library import index_pdf
from math_learning_assistant.storage import Repository


def text_pdf(text: str = "conditional expectation") -> bytes:
    """Create a small PDF with a real text layer."""
    writer = PdfWriter()
    page = writer.add_blank_page(width=320, height=220)
    name = NameObject
    font = DictionaryObject(
        {
            name("/Type"): name("/Font"),
            name("/Subtype"): name("/Type1"),
            name("/BaseFont"): name("/Helvetica"),
        }
    )
    page[name("/Resources")] = DictionaryObject(
        {name("/Font"): DictionaryObject({name("/F1"): font})}
    )
    stream = DecodedStreamObject()
    stream.set_data(f"BT /F1 12 Tf 24 180 Td ({text}) Tj ET".encode("ascii"))
    page[name("/Contents")] = stream
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def png_bytes() -> bytes:
    """Create a valid sample attachment."""
    buffer = io.BytesIO()
    Image.new("RGB", (12, 8), "teal").save(buffer, "PNG")
    return buffer.getvalue()


@pytest.fixture
def site(tmp_path, monkeypatch):
    """Serve a copy of the old data on an available loopback port."""
    monkeypatch.delenv("ECNU_API_KEY", raising=False)
    original = Repository(tmp_path / "old.sqlite3")
    course = original.create_course("概率论")
    session = original.create_session(course, "条件期望")
    original.set_learning_state(course, session, "第 3 章", "复习条件期望")
    material, _ = index_pdf(
        original, course, "讲义", "primary_textbook", "notes.pdf", text_pdf()
    )
    root = Path(math_learning_assistant.__file__).resolve().parents[2]
    with server.WorkspaceServer(
        0, root, tmp_path / "new.sqlite3", original.path
    ) as web:
        thread = Thread(target=web.serve_forever, daemon=True)
        thread.start()
        try:
            yield web, original, course, session, material
        finally:
            web.shutdown()
            thread.join()


def call(web, method, path, *, body=None, raw=None, headers=None) -> tuple:
    """Exercise the browser-facing HTTP contract."""
    actual = {"X-MLA-Request": "1", **(headers or {})}
    if body is not None:
        actual["Content-Type"] = "application/json"
        raw = json.dumps(body, ensure_ascii=False).encode()
    connection = HTTPConnection("127.0.0.1", web.server_port, timeout=5)
    try:
        connection.request(method, path, body=raw, headers=actual)
        response = connection.getresponse()
        data = response.read()
        if response.getheader("Content-Type", "").startswith("application/json"):
            data = json.loads(data)
        return response.status, data, dict(response.getheaders())
    finally:
        connection.close()


def course_route(course: str) -> str:
    """Address a specific course."""
    return f"/api/courses/{course}"


def test_earlier_topic_is_recalled_after_context_overflow() -> None:
    messages = []
    for question in ["最早的 GALOISBOUND 条件", *["unrelated question"] * 20]:
        messages.extend(
            [
                {"role": "user", "content": question},
                {"role": "assistant", "content": "推导" * 1300, "record": "{}"},
            ]
        )
    context = session_context(messages, "GALOISBOUND 的条件呢？", False, False)
    assert context.history[0]["content"] == "最早的 GALOISBOUND 条件"
    assert len(context.history) > 8
    assert sum(len(row["content"]) for row in context.history) <= TEXT_BUDGET


def test_followup_uses_earlier_text_and_referenced_image(site, monkeypatch):
    web, _, course, session, _ = site
    requests = []

    class RecordingClient(FakeChatECNU):
        def answer(self, **kwargs):
            requests.append(kwargs["input"])
            return super().answer(**kwargs)

    monkeypatch.setattr(server, "OpenAI", RecordingClient)
    old_url = "data:image/png;base64," + base64.b64encode(png_bytes()).decode()
    picture = {"type": "input_image", "image_url": old_url, "detail": "high"}
    web.repo.save_turn(course, session, "最初的已知条件", "条件保留", [picture], {})
    for turn in range(6):
        web.repo.save_turn(course, session, f"中间提问 {turn}", "中间回答", [], {})
    url = f"{course_route(course)}/sessions/{session}/messages"
    key = {"X-ECNU-Key": "mock-ecnu-test"}
    question = {"question": "请解释上张图片中的符号", "skill": "concept-explanation"}
    result = call(web, "POST", url, body=question, headers=key)
    assert result[0] == 200, result[1]
    assert requests[-1][0]["content"] == "最初的已知条件"
    assert picture in requests[-1][-1]["content"]
    assert result[1]["messages"][-1]["record"]["retrieval"] == []
    assert result[1]["messages"][-2]["image_count"] == 0
    question["question"] = "换个话题，解释连续性"
    assert call(web, "POST", url, body=question, headers=key)[0] == 200
    assert picture not in requests[-1][-1]["content"]


def test_migration_and_course_lifecycle(site):
    web, original, course, session, material = site
    old_hash = original.path.read_bytes()
    route = course_route(course)
    status, page, _ = call(web, "GET", "/")
    assert status == 200
    html = page.decode("utf-8")
    for asset in re.findall(r'="(/assets/[^\"]+)"', html):
        assert call(web, "GET", asset)[0] == 200, asset
    state = call(web, "GET", "/api/workspace")[1]
    assert len(state["skills"]) == 4 and all(state["skills"].values())
    detail = call(web, "GET", route)[1]
    assert detail["materials"][0]["material_id"] == material
    assert detail["sessions"][0]["current_task"] == "复习条件期望"
    assert (
        call(web, "PUT", route, body={"name": "新版课程", "teacher": "约定"})[0] == 200
    )
    new_session = call(web, "POST", f"{route}/sessions", body={"title": "例题"})[1][
        "session_id"
    ]
    assert new_session != session
    progress = {"location": "章节 2", "task": "下一题"}
    assert call(web, "PUT", f"{route}/sessions/{new_session}", body=progress)[0] == 200
    assert (
        call(web, "GET", f"{route}/sessions/{new_session}")[1]["session"][
            "current_task"
        ]
        == "下一题"
    )
    assert call(web, "DELETE", route)[0] == 200
    assert call(web, "GET", "/api/workspace")[1]["courses"] == []
    assert original.path.read_bytes() == old_hash
    assert original.course(course)["course_name"] == "概率论"


def test_pdf_upload_preview_retry_and_remove(site):
    web, _, course, _, _ = site
    route = course_route(course)
    upload = f"{route}/materials?" + urlencode(
        {"filename": "teacher.pdf", "title": "教师讲义", "role": "teacher_material"}
    )
    pdf = text_pdf("teacher conditional expectation")
    headers = {"Content-Type": "application/pdf"}
    response = call(web, "POST", upload, raw=pdf, headers=headers)
    assert response[0] == 200 and response[1]["created"]
    material = f"{route}/materials/{response[1]['material_id']}"
    duplicate = call(web, "POST", upload, raw=pdf, headers=headers)[1]
    assert not duplicate["created"]
    assert call(web, "GET", f"{material}/file")[1] == pdf
    part = call(web, "GET", f"{material}/file", headers={"Range": "bytes=1-4"})
    assert part[0:2] == (206, pdf[1:5])
    assert part[2]["Content-Range"] == f"bytes 1-4/{len(pdf)}"
    assert (
        call(web, "GET", f"{material}/file", headers={"Range": "bytes=999999-"})[0]
        == 416
    )
    invalid = call(web, "POST", upload, raw=b"broken PDF", headers=headers)
    assert invalid[0] == 400
    entries = call(web, "GET", route)[1]["materials"]
    failed = next(m for m in entries if m["indexing_status"] == "failed")
    assert (
        call(web, "POST", f"{route}/materials/{failed['material_id']}/retry")[0] == 400
    )
    assert call(web, "DELETE", material)[0] == 200
    assert call(web, "GET", f"{material}/file")[0] == 404


class FakeChatECNU:
    """Stand in only for the remote service, keeping retrieval and persistence real."""

    def __init__(self, **settings) -> None:
        assert settings["base_url"] == server.ECNU_BASE_URL
        assert settings["api_key"] == "mock-ecnu-test"
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.route))
        self.responses = SimpleNamespace(create=self.answer)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def route(self, **kwargs):
        """Return a valid structured routing decision."""
        payload = {
            "route": "problem-tutoring",
            "reason": "需要提示",
            "clarification": "",
        }
        message = SimpleNamespace(content=json.dumps(payload), refusal=None)
        return SimpleNamespace(
            choices=[SimpleNamespace(finish_reason="stop", message=message)]
        )

    def answer(self, **kwargs):
        """Return a deterministic answer containing Markdown and LaTeX."""
        return SimpleNamespace(
            status="completed",
            id="qa-response",
            output_text=r"**起步**：试着展开 $E[X \mid Y]$。",
            usage=SimpleNamespace(
                model_dump=lambda: {"input_tokens": 12, "output_tokens": 8}
            ),
        )


@pytest.mark.parametrize("skill", [None, *server.SUPPORTED_SKILLS])
def test_turn_with_four_skills_and_page_scoped_attachments(site, monkeypatch, skill):
    web, original, course, session, _ = site
    monkeypatch.setattr(server, "OpenAI", FakeChatECNU)
    route = course_route(course)
    turn = f"{route}/sessions/{session}"
    data = {"question": "提示 conditional expectation", "skill": skill}
    assert call(web, "POST", f"{turn}/messages", body=data)[0] == 401
    key = {"X-ECNU-Key": "mock-ecnu-test"}
    text = call(web, "POST", f"{turn}/messages", body=data, headers=key)
    assert text[0] == 200, text[1]
    saved = text[1]["messages"][-1]["record"]
    assert saved["skills"][0]["name"] == (skill or "problem-tutoring")
    assert saved["sources"][0]["role"] == "primary_textbook"
    assert saved["generation_usage"]["input_tokens"] == 12
    assert text[1]["prior_primary"] is True
    assert "mock-ecnu-test" not in json.dumps(text[1])
    png = png_bytes()
    image = {"name": "page.png", "base64": base64.b64encode(png).decode()}
    images = call(
        web,
        "POST",
        f"{turn}/messages",
        body={
            **data,
            "question": "",
            "images": [image, image],
            "refine_answer": True,
        },
        headers=key,
    )
    assert images[0] == 200, images[1]
    question, response = images[1]["messages"][-2:]
    assert question["image_count"] == 2
    assert response["record"]["retrieval"] == []
    if skill != "language-refinement":
        assert response["record"]["refinement"]["status"] == "completed"
    attachment = f"images/{question['message_id']}/1"
    assert call(web, "GET", f"{turn}/{attachment}")[1] == png
    other = call(web, "POST", "/api/courses", body={"name": "代数"})[1]["course_id"]
    assert (
        call(web, "GET", f"{course_route(other)}/sessions/{session}/{attachment}")[0]
        == 400
    )
    assert call(web, "DELETE", f"{turn}/messages")[0] == 200
    assert call(web, "GET", turn)[1]["messages"] == []
    assert original.session(course, session)["current_task"] == "复习条件期望"
