"""Opt-in integration smoke test; ordinary tests never make a live call."""

import os
from pathlib import Path

import pytest
from openai import OpenAI

from math_learning_assistant.agent import ECNU_BASE_URL, run_turn
from math_learning_assistant.course_context import CourseContext
from math_learning_assistant.skill_loader import load_skill


@pytest.mark.live
@pytest.mark.skipif(
    os.environ.get("RUN_LIVE_API_TEST") != "1" or not os.environ.get("ECNU_API_KEY"),
    reason="Requires RUN_LIVE_API_TEST=1 and ECNU_API_KEY",
)
def test_live_concept_response():
    skill = load_skill(Path(__file__).resolve().parents[1])
    with OpenAI(
        base_url=ECNU_BASE_URL,
        api_key=os.environ["ECNU_API_KEY"],
        timeout=90.0,
        max_retries=0,
    ) as client:
        result = run_turn(
            client,
            os.environ.get("ECNU_MODEL", "ecnu-max"),
            skill,
            CourseContext(primary_textbook="尚未提供原文的试用教材"),
            "π系对可数交封闭吗？未提供教材，请说明材料限制，简短回答。",
            [],
            [],
        )
    assert result.text.strip()
    assert result.response_id


@pytest.mark.live
@pytest.mark.skipif(
    os.environ.get("RUN_LIVE_API_TEST") != "1" or not os.environ.get("ECNU_API_KEY"),
    reason="Requires RUN_LIVE_API_TEST=1 and ECNU_API_KEY",
)
def test_live_routing():
    from math_learning_assistant.router import route_request

    with OpenAI(
        base_url=ECNU_BASE_URL,
        api_key=os.environ["ECNU_API_KEY"],
        timeout=90.0,
        max_retries=0,
    ) as client:
        result = route_request(
            client,
            os.getenv("ECNU_MODEL", "ecnu-max"),
            "请帮我解一道习题，先给提示。",
            [],
        )
    assert result.route == "unsupported"
