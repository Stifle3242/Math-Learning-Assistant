"""Verify actual file loading and failures without network access."""

from hashlib import sha256
from pathlib import Path

import pytest

from math_learning_assistant.skill_loader import SkillLoadError, load_skill


@pytest.fixture
def instruction_root(tmp_path):
    for name, text in {
        "references/common-rules.md": "Shared mathematical rules",
        "skills/concept-explanation/SKILL.md": (
            "---\nname: concept-explanation\ndescription: Test\n---\n"
            "# Concept Explanation\nTest instructions"
        ),
    }.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return tmp_path


def test_loading_and_identification(instruction_root):
    result = load_skill(instruction_root)
    assert result.common_rules == "Shared mathematical rules"
    assert result.instructions == (
        "---\nname: concept-explanation\ndescription: Test\n---\n"
        "# Concept Explanation\nTest instructions"
    )
    assert result.name == "concept-explanation"
    assert result.fingerprint == sha256(result.instructions.encode()).hexdigest()
    assert result.skill_path.is_file()


@pytest.mark.parametrize(
    "relative", ["references/common-rules.md", "skills/concept-explanation/SKILL.md"]
)
@pytest.mark.parametrize("failure", ["missing", "empty", "invalid_utf8"])
def test_file_failures(instruction_root, relative, failure):
    path = instruction_root / relative
    if failure == "missing":
        path.unlink()
    else:
        path.write_bytes(b" \n" if failure == "empty" else b"\xff\xfe\xff")
    with pytest.raises(SkillLoadError, match=str(path.name)):
        load_skill(instruction_root)


def test_wrong_skill(instruction_root):
    (instruction_root / "skills/concept-explanation/SKILL.md").write_text(
        "# Another Skill", encoding="utf-8"
    )
    with pytest.raises(SkillLoadError, match="标识"):
        load_skill(instruction_root)


def test_runtime_reload(instruction_root):
    first = load_skill(instruction_root)
    first.skill_path.write_text(
        first.instructions + "\nNew instruction", encoding="utf-8"
    )
    assert load_skill(instruction_root).fingerprint != first.fingerprint


def test_real_project_files():
    result = load_skill(Path(__file__).resolve().parents[1])
    assert "Source Authority" in result.common_rules
    assert "End of Concept Explanation Skill" in result.instructions


def test_unreadable_file(instruction_root, monkeypatch):
    def denied(*args, **kwargs):
        raise PermissionError("denied")

    monkeypatch.setattr(Path, "read_text", denied)
    with pytest.raises(SkillLoadError, match="PermissionError"):
        load_skill(instruction_root)
