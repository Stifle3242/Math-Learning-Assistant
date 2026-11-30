"""Exercise request construction, session continuity, and failure isolation."""

from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import httpx
import pytest
from openai import APIConnectionError, RateLimitError
from pydantic import ValidationError

from math_learning_assistant.agent import AgentError, Attachment, run_turn
from math_learning_assistant.course_context import CourseContext
from math_learning_assistant.skill_loader import load_skill


@pytest.fixture
def setup():
    client = Mock()
    client.responses.create.return_value = SimpleNamespace(
        status="completed",
        output_text="概念解释",
        id="resp_test",
        _request_id="req_test",
    )
    skill = load_skill(Path(__file__).resolve().parents[1])
    course = CourseContext(
        primary_textbook="测试主教材", supplementary_textbooks=["不发送"]
    )
    return client, skill, course


def test_instructions_context_and_multiturn(setup):
    client, skill, course = setup
    first = run_turn(client, "test-model", skill, course, "第一问", [], [])
    second = run_turn(client, "test-model", skill, course, "继续", first.history, [])
    request = client.responses.create.call_args.kwargs
    assert skill.common_rules in request["instructions"]
    assert skill.instructions in request["instructions"]
    assert request["store"] is False
    assert "测试主教材" in request["input"][-1]["content"][0]["text"]
    assert "不发送" not in str(request)
    assert request["input"][0] == first.history[0]
    assert len(first.history) == 2
    assert len(second.history) == 4


def test_image_inputs_and_retention(setup):
    client, skill, course = setup
    attachments = [
        Attachment("page.png", b"\x89PNG\r\n\x1a\nTEST", "primary_textbook"),
    ]
    result = run_turn(client, "test", skill, course, "解释", [], attachments)
    content = client.responses.create.call_args.kwargs["input"][0]["content"]
    assert content[3]["image_url"].startswith("data:image/png;base64,")
    run_turn(client, "test", skill, course, "继续", result.history, [])
    assert client.responses.create.call_args.kwargs["input"][0]["content"] == content


@pytest.mark.parametrize(
    "question,model", [(" ", "test"), ("问", ""), ("x" * 20001, "t")]
)
def test_invalid_inputs(setup, question, model):
    client, skill, course = setup
    with pytest.raises(AgentError):
        run_turn(client, model, skill, course, question, [], [])
    client.responses.create.assert_not_called()


@pytest.mark.parametrize(
    "attachment",
    [
        Attachment("empty.pdf", b"", "primary_textbook"),
        Attachment("fake.pdf", b"not a pdf", "primary_textbook"),
        Attachment("valid.pdf", b"%PDF-test", "primary_textbook"),
        Attachment("script.exe", b"MZ", "primary_textbook"),
        Attachment(
            "large.pdf", b"%PDF-" + b"a" * (20 * 1024 * 1024), "primary_textbook"
        ),
    ],
)
def test_bad_attachment(setup, attachment):
    client, skill, course = setup
    with pytest.raises(AgentError):
        run_turn(client, "test", skill, course, "解释", [], [attachment])
    client.responses.create.assert_not_called()


def test_total_attachment_limit(setup):
    client, skill, course = setup
    with pytest.raises(AgentError, match="40 MiB"):
        run_turn(
            client,
            "test",
            skill,
            course,
            "解释",
            [],
            [Attachment("a.pdf", b"%PDF-test", "primary_textbook")],
            prior_attachment_bytes=40 * 1024 * 1024,
        )


@pytest.mark.parametrize("failure", ["connection", "rate_limit", "incomplete", "empty"])
def test_failure_does_not_change_history(setup, failure):
    client, skill, course = setup
    request = httpx.Request("POST", "https://chat.ecnu.edu.cn/open/api/v1/responses")
    if failure == "connection":
        client.responses.create.side_effect = APIConnectionError(request=request)
    elif failure == "rate_limit":
        client.responses.create.side_effect = RateLimitError(
            "limited", response=httpx.Response(429, request=request), body=None
        )
    elif failure == "incomplete":
        client.responses.create.return_value.status = "incomplete"
    else:
        client.responses.create.return_value.output_text = ""
    history = [{"role": "user", "content": "previous"}]
    with pytest.raises(AgentError):
        run_turn(client, "test", skill, course, "解释", history, [])
    assert history == [{"role": "user", "content": "previous"}]


def test_primary_textbook_required():
    with pytest.raises(ValidationError):
        CourseContext(primary_textbook=" ")
