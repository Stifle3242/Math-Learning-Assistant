"""Persistence, real PDF extraction, authority and request-isolation tests."""

import io
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import pytest
from PIL import Image
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from math_learning_assistant.agent import Attachment
from math_learning_assistant.learning import execute_learning
from math_learning_assistant.library import index_pdf, retrieve, search
from math_learning_assistant.storage import Repository

ROOT = Path(__file__).resolve().parents[1]


def pdf_bytes(text="continuity primary alpha"):
    writer = PdfWriter()
    page = writer.add_blank_page(width=500, height=700)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
    )
    stream = DecodedStreamObject()
    stream.set_data(f"BT /F1 12 Tf 40 600 Td ({text}) Tj ET".encode())
    page[NameObject("/Contents")] = stream
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


@pytest.fixture
def setup(tmp_path):
    repo = Repository(tmp_path / "test.sqlite3")
    a = repo.create_course("analysis")
    b = repo.create_course("algebra")
    sa = repo.create_session(a, "A")
    sb = repo.create_session(b, "B")
    index_pdf(repo, a, "Alpha", "primary_textbook", "a.pdf", pdf_bytes())
    index_pdf(
        repo, b, "Beta", "primary_textbook", "b.pdf", pdf_bytes("continuity beta")
    )
    return repo, a, b, sa, sb


def client_mock():
    client = Mock()
    client.responses.create.return_value = SimpleNamespace(
        status="completed",
        output_text="Explanation [S1]",
        id="resp_test",
        usage=SimpleNamespace(
            model_dump=lambda: {"input_tokens": 30, "output_tokens": 10}
        ),
    )
    return client


def run(setup, **kwargs):
    repo, a, _, sa, _ = setup
    options = dict(
        repo=repo,
        root=ROOT,
        client=client_mock(),
        model="ecnu-max",
        course_id=a,
        session_id=sa,
        question="continuity",
        attachments=[],
        manual_skill="concept-explanation",
    )
    options.update(kwargs)
    record = execute_learning(**options)
    return record, options["client"]


def test_real_pdf_dedup_isolation_removal(setup):
    repo, a, b, sa, sb = setup
    hits = search(repo, a, "primary_textbook", "continuity")
    assert len(hits) == 1 and hits[0]["title"] == "Alpha" and hits[0]["page"] == 1
    mid, created = index_pdf(
        repo, a, "Same", "primary_textbook", "copy.pdf", pdf_bytes()
    )
    assert not created and len(repo.materials(a)) == 1
    repo.remove_material(b, mid)
    assert search(repo, a, "primary_textbook", "continuity")
    repo.delete_course(a)
    assert not search(repo, a, "primary_textbook", "continuity")
    assert search(repo, b, "primary_textbook", "continuity")[0]["title"] == "Beta"
    with pytest.raises(ValueError):
        repo.messages(b, sa)
    assert repo.session(b, sb)


def test_scan_failure_and_retry_status(setup):
    repo, a, *_ = setup
    with pytest.raises(ValueError, match="没有可提取"):
        index_pdf(repo, a, "Scan", "primary_textbook", "scan.pdf", pdf_bytes(""))
    assert repo.materials(a)[1]["indexing_status"] == "failed"
    assert not search(repo, a, "primary_textbook", "unknownword")


def test_source_authority(setup):
    repo, a, *_ = setup
    index_pdf(
        repo,
        a,
        "Extra",
        "supplementary_textbook",
        "s.pdf",
        pdf_bytes("continuity supplement"),
    )
    hits, logs = retrieve(repo, a, "continuity", 3, False, False)
    assert [h["title"] for h in hits] == ["Alpha"]
    assert all(log["role"] != "supplementary_textbook" for log in logs)
    with pytest.raises(ValueError):
        retrieve(repo, a, "continuity", 3, True, False)
    hits, _ = retrieve(repo, a, "continuity", 3, True, True)
    assert [h["title"] for h in hits] == ["Alpha", "Extra"]
    index_pdf(
        repo, a, "Teacher", "teacher_material", "t.pdf", pdf_bytes("continuity teacher")
    )
    hits, logs = retrieve(repo, a, "continuity", 3, False, False)
    assert [h["title"] for h in hits] == ["Teacher"] and len(logs) == 1


def test_request_history_and_course_isolation(setup):
    repo, a, b, sa, sb = setup
    repo.set_learning_state(a, sa, "secret_location", "secret_task")
    run(setup, question="continuity secret_question")
    record, client = run(setup, course_id=b, session_id=sb)
    request = json.dumps(client.responses.create.call_args.kwargs)
    assert "Beta" in request and "Alpha" not in request and "secret_" not in request
    new_session = repo.create_session(a, "separate")
    _, client = run(setup, session_id=new_session)
    assert "secret_" not in json.dumps(client.responses.create.call_args.kwargs)
    assert record["generation_usage"]["input_tokens"] == 30
    assert len(repo.messages(a, sa)) == 2
    reopened = Repository(repo.path)
    assert len(reopened.messages(b, sb)) == 2
    repo.clear_session(a, sa)
    assert not repo.messages(a, sa) and repo.session(a, sa)["current_location"] == ""
    assert len(repo.messages(b, sb)) == 2


def png_attachment():
    data = io.BytesIO()
    Image.new("RGB", (2, 2)).save(data, format="PNG")
    return Attachment("page.png", data.getvalue(), "primary_textbook")


@pytest.mark.parametrize("count", [1, 2])
def test_images_no_search_and_explicit_comparison(setup, count):
    images = [png_attachment()] * count
    with patch("math_learning_assistant.learning.retrieve") as retrieval:
        record, client = run(setup, attachments=images)
        retrieval.assert_not_called()
    assert record["sources"] == [] and record["image_count"] == count
    parts = client.responses.create.call_args.kwargs["input"][-1]["content"]
    assert sum(p.get("detail") == "high" for p in parts) == count
    record, _ = run(setup, attachments=images, compare_images=True)
    assert record["sources"][0]["title"] == "Alpha"
    repo, _, b, _, sb = setup
    _, client = run(setup, course_id=b, session_id=sb)
    assert "data:image" not in json.dumps(client.responses.create.call_args.kwargs)
    assert repo.messages(b, sb)[0]["payload"] == "[]"


def test_supplementary_history_does_not_leak(setup):
    repo, a, *_ = setup
    index_pdf(
        repo,
        a,
        "Supplement",
        "supplementary_textbook",
        "s.pdf",
        pdf_bytes("continuity EXTRA_SECRET"),
    )
    with pytest.raises(ValueError):
        run(setup, allow_supplementary=True)
    run(setup)
    client = client_mock()
    client.responses.create.return_value.output_text = "EXTRA_SECRET explained"
    record, _ = run(setup, client=client, allow_supplementary=True)
    assert record["supplementary_used"]
    _, client = run(setup)
    assert "EXTRA_SECRET" not in json.dumps(client.responses.create.call_args.kwargs)


def test_invalid_image_and_failed_generation_do_not_commit(setup):
    repo, a, _, sa, _ = setup
    with pytest.raises(ValueError):
        run(
            setup,
            attachments=[
                Attachment("bad.png", b"\x89PNG\r\n\x1a\n", "primary_textbook")
            ],
        )
    client = client_mock()
    client.responses.create.return_value.status = "incomplete"
    with pytest.raises(ValueError):
        run(setup, client=client)
    assert repo.messages(a, sa) == []


def test_combined_route_one_generation(setup):
    client = client_mock()
    client.chat.completions.create.return_value = SimpleNamespace(
        choices=[
            SimpleNamespace(
                finish_reason="stop",
                message=SimpleNamespace(
                    refusal=None,
                    content=json.dumps(
                        {
                            "route": "section-explanation",
                            "reason": "section",
                            "clarification": "",
                        }
                    ),
                ),
            )
        ],
        usage=SimpleNamespace(model_dump=lambda: {"total_tokens": 20}),
    )
    record, client = run(setup, client=client, manual_skill=None)
    assert len(record["skills"]) == 2
    assert record["routing_usage"]["total_tokens"] == 20
    assert client.responses.create.call_count == 1


def test_image_source_scope_without_retrieval(setup):
    record, client = run(setup, question="", attachments=[png_attachment()])
    request = client.responses.create.call_args.kwargs
    assert "Retrieval facts:" not in request["instructions"]
    parts = request["input"][-1]["content"]
    reference = json.loads(parts[0]["text"])
    assert reference["image_sources"] == [{"image_number": 1}]
    assert reference["search_performed"] is False
    assert "数学问题，给出直观理解" in parts[1]["text"]
    assert record["prompt_policy"] == "source-scope-v2"
    assert (
        "If the exact source location cannot be established, state the limitation."
        not in request["instructions"]
    )


def test_retrieval_source_scope_still_preserves_citations(setup):
    _, client = run(setup, attachments=[png_attachment()], compare_images=True)
    request = client.responses.create.call_args.kwargs
    assert "Retrieval facts:" in request["instructions"]
    assert "no match does not establish absence" in request["instructions"]
    reference = json.loads(request["input"][-1]["content"][0]["text"])
    assert reference["authorized_sources"][0]["citation"] == "S1"


def test_refinement_skill_standalone(setup):
    record, client = run(
        setup,
        question="Translate: Let G be a group.",
        manual_skill="language-refinement",
        refine_answer=True,
    )
    assert record["skills"][0]["name"] == "language-refinement"
    assert client.responses.create.call_count == 1
    client.chat.completions.create.assert_not_called()


def test_optional_refinement_preserves_draft(setup):
    client = client_mock()
    original = client.responses.create.return_value
    edited = SimpleNamespace(
        status="completed",
        output_text="润色后的回答 [S1]",
        id="edited",
        usage=SimpleNamespace(model_dump=lambda: {"total_tokens": 12}),
    )
    client.responses.create.side_effect = [original, edited]
    record, _ = run(setup, client=client, refine_answer=True)
    assert client.responses.create.call_count == 2
    assert record["original_answer"] == original.output_text
    assert record["answer"] == edited.output_text
    assert record["refinement_usage"]["total_tokens"] == 12
    request = client.responses.create.call_args.kwargs
    assert json.loads(request["input"][0]["content"])["draft"] == original.output_text


def test_failed_refinement_keeps_original(setup):
    client = client_mock()
    original = client.responses.create.return_value
    client.responses.create.side_effect = [original, ValueError("incomplete")]
    record, _ = run(setup, client=client, refine_answer=True)
    assert record["refinement"]["status"] == "failed"
    assert record["answer"] == original.output_text
    repo, cid, _, sid, _ = setup
    assert repo.messages(cid, sid)[-1]["content"] == original.output_text


def test_automatic_refinement_route(setup):
    client = client_mock()
    client.chat.completions.create.return_value = SimpleNamespace(
        choices=[
            SimpleNamespace(
                finish_reason="stop",
                message=SimpleNamespace(
                    refusal=None,
                    content=json.dumps(
                        {
                            "route": "language-refinement",
                            "reason": "翻译",
                            "clarification": "",
                        }
                    ),
                ),
            )
        ],
        usage=None,
    )
    record, _ = run(
        setup, client=client, manual_skill=None, question="翻译这段数学文本"
    )
    assert record["routing"]["route"] == "language-refinement"
    assert record["skills"][0]["name"] == "language-refinement"


def test_tutoring_image_starts_with_hint(setup):
    record, client = run(
        setup,
        manual_skill="problem-tutoring",
        question="",
        attachments=[png_attachment()],
    )
    assert record["skills"][0]["name"] == "problem-tutoring"
    request = client.responses.create.call_args.kwargs
    assert "先给一个起步提示" in request["input"][-1]["content"][1]["text"]
    assert "# Problem Tutoring" in request["instructions"]
    client.chat.completions.create.assert_not_called()


def test_automatic_tutoring_keeps_saved_problem(setup):
    repo, cid, _, sid, _ = setup
    repo.set_learning_state(cid, sid, "1.2", "Prove problem A with hypothesis H")
    client = client_mock()
    client.chat.completions.create.return_value = SimpleNamespace(
        choices=[
            SimpleNamespace(
                finish_reason="stop",
                message=SimpleNamespace(
                    refusal=None,
                    content=json.dumps(
                        {
                            "route": "problem-tutoring",
                            "reason": "提示",
                            "clarification": "",
                        }
                    ),
                ),
            )
        ],
        usage=None,
    )
    record, _ = run(setup, client=client, question="继续给一个提示", manual_skill=None)
    route_input = json.loads(
        client.chat.completions.create.call_args.kwargs["messages"][1]["content"]
    )
    assert "hypothesis H" in route_input["history"][0]["content"]
    assert record["routing"]["route"] == "problem-tutoring"


def test_tutoring_complete_solution_is_explicit(setup):
    _, client = run(setup, manual_skill="problem-tutoring", question="请给完整解答")
    assert (
        client.responses.create.call_args.kwargs["input"][-1]["content"][1]["text"]
        == "请给完整解答"
    )


def test_tutoring_survives_concept_detour(setup):
    run(setup, manual_skill="problem-tutoring", question="ProblemXYZ：给一个提示")
    run(setup, manual_skill="concept-explanation", question="什么是连续性？")
    _, client = run(setup, manual_skill="problem-tutoring", question="回到刚才的题")
    history = client.responses.create.call_args.kwargs["input"][:-1]
    assert "ProblemXYZ" in json.dumps(history, ensure_ascii=False)


def test_tutoring_refinement_preserves_help_level(setup):
    _, client = run(
        setup,
        manual_skill="problem-tutoring",
        question="只给一个提示",
        refine_answer=True,
    )
    assert (
        "keep hints as hints"
        in client.responses.create.call_args.kwargs["instructions"]
    )


def test_proof_image_request_teaches_strategy_without_filename(setup):
    _, client = run(
        setup,
        question="",
        manual_skill="proof-analysis",
        attachments=[png_attachment()],
    )
    request = client.responses.create.call_args.kwargs
    parts = request["input"][-1]["content"]
    assert "自然写进相应的推导" in parts[1]["text"]
    assert json.loads(parts[0]["text"])["image_sources"] == [{"image_number": 1}]
    assert "an arbitrary interval need not" in request["instructions"].lower()
    assert any(part["type"] == "input_image" for part in parts)
