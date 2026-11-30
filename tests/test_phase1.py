"""Validate dynamic discovery, routing contracts, and execution isolation."""

import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from math_learning_assistant.course_context import CourseContext
from math_learning_assistant.executor import execute_request
from math_learning_assistant.router import RoutingError, route_request
from math_learning_assistant.skill_loader import (
    SkillLoadError,
    discover_skills,
    load_skill,
)

ROOT = Path(__file__).resolve().parents[1]


def reply(route, clarification=""):
    return SimpleNamespace(
        choices=[
            SimpleNamespace(
                finish_reason="stop",
                message=SimpleNamespace(
                    refusal=None,
                    content=json.dumps(
                        {
                            "route": route,
                            "reason": "测试分类",
                            "clarification": clarification,
                        }
                    ),
                ),
            )
        ]
    )


def test_discovery_and_new_skill(tmp_path):
    path = tmp_path / "skills/new-skill/SKILL.md"
    path.parent.mkdir(parents=True)
    path.write_text("---\nname: new-skill\ndescription: New\n---\nInstructions")
    rules = tmp_path / "references/common-rules.md"
    rules.parent.mkdir()
    rules.write_text("Common")
    assert "new-skill" in discover_skills(tmp_path)
    assert load_skill(tmp_path, "new-skill").description == "New"


@pytest.mark.parametrize(
    "metadata",
    [
        "name: wrong\ndescription: ok",
        "name: new-skill",
        "[bad",
        "name: new-skill\ndescription: ''",
    ],
)
def test_invalid_metadata(tmp_path, metadata):
    path = tmp_path / "skills/new-skill/SKILL.md"
    path.parent.mkdir(parents=True)
    path.write_text(f"---\n{metadata}\n---\nBody")
    with pytest.raises(SkillLoadError):
        load_skill(tmp_path, "new-skill")


@pytest.mark.parametrize(
    "route",
    ["concept-explanation", "proof-analysis", "unsupported", "needs_clarification"],
)
def test_routes_and_schema(route):
    client = Mock()
    client.chat.completions.create.return_value = reply(route, "请提供具体段落")
    result = route_request(client, "ecnu-max", "问题", [], "教材摘录")
    assert result.route == route
    request = client.chat.completions.create.call_args.kwargs
    assert request["response_format"]["json_schema"]["strict"] is True
    assert "教材摘录" in request["messages"][-1]["content"]


@pytest.mark.parametrize("skill", ["concept-explanation", "proof-analysis"])
def test_manual_bypasses_api(skill):
    client = Mock()
    assert (
        route_request(client, "ecnu-max", "问题", [], manual_skill=skill).route == skill
    )
    client.chat.completions.create.assert_not_called()


def test_bad_json_no_fallback():
    client = Mock()
    client.chat.completions.create.return_value = reply("unimplemented-skill")
    with pytest.raises(RoutingError):
        route_request(client, "ecnu-max", "问题", [])


@pytest.mark.parametrize("route", ["unsupported", "needs_clarification"])
def test_nonexecuting_routes(route):
    client = Mock()
    client.chat.completions.create.return_value = reply(route, "请提供段落")
    record = {}
    answer, history, sent = execute_request(
        client,
        "ecnu-max",
        ROOT,
        CourseContext(primary_textbook="教材"),
        "问题",
        [],
        [],
        "",
        [],
        0,
        None,
        record,
    )
    assert answer and len(history) == 2 and not sent
    assert record["skill_loaded"] is False
    client.responses.create.assert_not_called()


def test_proof_instructions_and_runtime_reload():
    client = Mock()
    client.responses.create.return_value = SimpleNamespace(
        status="completed", output_text="证明分析", id="resp_mock", _request_id=None
    )
    record = {}
    execute_request(
        client,
        "ecnu-max",
        ROOT,
        CourseContext(primary_textbook="教材"),
        "证明为什么成立",
        [],
        [],
        "给定证明",
        [],
        0,
        "proof-analysis",
        record,
    )
    request = client.responses.create.call_args.kwargs
    skill = load_skill(ROOT, "proof-analysis")
    assert skill.instructions in request["instructions"]
    assert skill.common_rules in request["instructions"]
    assert "Only proof-analysis" in request["instructions"]
    assert record["skill_loaded"] and record["stage"] == "completed"


def test_missing_selected_skill_never_generates(tmp_path):
    rules = tmp_path / "references/common-rules.md"
    rules.parent.mkdir()
    rules.write_text("Common")
    (tmp_path / "skills").mkdir()
    client, record = Mock(), {}
    with pytest.raises(SkillLoadError):
        execute_request(
            client,
            "ecnu-max",
            tmp_path,
            CourseContext(primary_textbook="教材"),
            "证明",
            [],
            [],
            "",
            [],
            0,
            "proof-analysis",
            record,
        )
    assert not record["skill_loaded"]
    client.responses.create.assert_not_called()


def test_router_retains_previous_excerpt():
    client = Mock()
    client.chat.completions.create.return_value = reply("unsupported")
    history = [
        {
            "role": "user",
            "content": [
                {"type": "input_text", "text": "previous textbook passage"},
                {"type": "input_image", "image_url": "must-not-serialize-image"},
            ],
        }
    ]
    execute_request(
        client,
        "ecnu-max",
        ROOT,
        CourseContext(primary_textbook="教材"),
        "继续",
        history,
        [],
        "",
        [],
        0,
        None,
        {},
    )
    content = client.chat.completions.create.call_args.kwargs["messages"][-1]["content"]
    assert "previous textbook passage" in content
    assert "must-not-serialize-image" not in content
