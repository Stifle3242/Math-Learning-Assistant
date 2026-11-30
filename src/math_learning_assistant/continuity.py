"""Recover bounded context from the active learning conversation."""

import json
import re
from dataclasses import dataclass

from math_learning_assistant.library import search_tokens

TEXT_BUDGET = 36_000
RECALL_BUDGET = 6_000
IMAGE_REFERENCE = re.compile(
    r"图片|截图|上图|附图|图[中里上]|[这那前]张图|上一张|刚才的图"
)


@dataclass(frozen=True)
class SessionContext:
    """Text for routing and generation, plus the referenced image turn."""

    history: list[dict[str, str]]
    image_message_id: int | None
    supplementary_used: bool = False


def _shorten(text: str, size: int) -> str:
    if len(text) <= size:
        return text
    marker = "\n[…中间略…]\n"
    head = (size - len(marker)) * 2 // 3
    tail = size - len(marker) - head
    return text[:head] + marker + text[-tail:]


def _pair(user: dict, assistant: dict, budget: int) -> list[dict[str, str]]:
    question, answer = user["content"], assistant["content"]
    user_size = min(len(question), max(budget // 2, budget - len(answer)))
    answer_size = budget - user_size
    return [
        {"role": "user", "content": _shorten(question, user_size)},
        {"role": "assistant", "content": _shorten(answer, answer_size)},
    ]


def session_context(
    messages: list[dict], question: str, allow_supplementary: bool, has_images: bool
) -> SessionContext:
    """Use the latest turns and recover relevant earlier turns within a text budget."""
    turns = []
    for user, assistant in zip(messages[::2], messages[1::2], strict=False):
        if (user["role"], assistant["role"]) != ("user", "assistant"):
            continue
        supplementary = bool(json.loads(assistant["record"]).get("supplementary_used"))
        if not supplementary or allow_supplementary:
            turns.append((user, assistant, supplementary))

    sizes = [len(u["content"]) + len(a["content"]) for u, a, _ in turns]
    overflow = sum(sizes) > TEXT_BUDGET
    recent_budget = TEXT_BUDGET - RECALL_BUDGET if overflow else TEXT_BUDGET
    selected: dict[int, list[dict[str, str]]] = {}
    recent_start = len(turns)
    for i in reversed(range(len(turns))):
        if selected and sizes[i] > recent_budget:
            break
        selected[i] = _pair(*turns[i][:2], recent_budget)
        recent_budget -= min(sizes[i], recent_budget)
        recent_start = i

    if overflow and recent_start:
        terms = set(search_tokens(question))
        if len(terms) < 4:
            for user, _, _ in turns[-2:]:
                terms.update(search_tokens(user["content"][:400]))
        ranked = []
        for i, (user, assistant, _) in enumerate(turns[:recent_start]):
            user_matches = terms.intersection(search_tokens(user["content"]))
            answer_matches = terms.intersection(search_tokens(assistant["content"]))
            score = len(user_matches) * 2 + len(answer_matches)
            if score:
                ranked.append((score, i))
        for _, i in sorted(ranked, reverse=True)[:3]:
            selected[i] = _pair(*turns[i][:2], RECALL_BUDGET // 3)

    image_message_id = None
    if not has_images and IMAGE_REFERENCE.search(question):
        for user, _, _ in reversed(turns):
            count = user.get("image_count")
            if count is None:
                count = len(json.loads(user.get("payload", "[]")))
            if count:
                image_message_id = user["message_id"]
                break

    history = [message for i in sorted(selected) for message in selected[i]]
    return SessionContext(history, image_message_id, any(turns[i][2] for i in selected))
