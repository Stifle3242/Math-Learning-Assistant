"""Discover and load Markdown Skills with validated YAML metadata."""

import re
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError


class SkillLoadError(ValueError):
    """An instruction file or its metadata cannot be loaded."""


class SkillMetadata(BaseModel):
    """Required frontmatter fields; other metadata remains extensible."""

    model_config = ConfigDict(extra="allow", str_strip_whitespace=True)
    name: str = Field(pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    description: str = Field(min_length=1)


@dataclass(frozen=True)
class LoadedSkill:
    """Successfully read instructions with paths and text fingerprints."""

    name: str
    skill_path: Path
    common_rules_path: Path
    common_rules: str
    instructions: str
    fingerprint: str
    common_rules_fingerprint: str
    description: str = ""


def read_instruction(path: Path) -> str:
    """Read a nonempty UTF-8 file with a path-specific error."""
    try:
        text = path.read_text(encoding="utf-8-sig")
    except (OSError, UnicodeError) as exc:
        raise SkillLoadError(f"无法读取 {path}：{type(exc).__name__}") from exc
    if not text.strip():
        raise SkillLoadError(f"文件为空：{path}")
    return text


def parse_metadata(text: str, path: Path) -> SkillMetadata:
    """Parse safe YAML frontmatter without treating body text as metadata."""
    match = re.match(r"\A---\s*\n(.*?)\n---\s*\n", text, re.DOTALL)
    if not match:
        raise SkillLoadError(f"缺少 YAML 元数据标识：{path}")
    try:
        metadata = SkillMetadata.model_validate(yaml.safe_load(match.group(1)))
    except (yaml.YAMLError, ValidationError) as exc:
        raise SkillLoadError(f"无效 Skill 元数据：{path}") from exc
    if metadata.name != path.parent.name:
        raise SkillLoadError(f"Skill 名称与目录不一致：{path}")
    if not text[match.end() :].strip():
        raise SkillLoadError(f"Skill 正文为空：{path}")
    return metadata


def discover_skills(project_root: Path) -> dict[str, Path]:
    """Discover existing SKILL.md files, including future Skill directories."""
    directory = project_root.resolve() / "skills"
    if not directory.is_dir():
        raise SkillLoadError(f"Skill 目录不存在：{directory}")
    try:
        return {
            path.parent.name: path
            for path in sorted(directory.glob("*/SKILL.md"))
            if path.is_file()
        }
    except OSError as exc:
        raise SkillLoadError(f"无法扫描 Skill 目录：{directory}") from exc


def load_skill(
    project_root: Path, skill_name: str = "concept-explanation"
) -> LoadedSkill:
    """Read the selected Skill and shared rules anew on every call."""
    paths = discover_skills(project_root)
    if skill_name not in paths:
        raise SkillLoadError(f"缺少 Skill 文件 SKILL.md：{skill_name}")
    path = paths[skill_name]
    instructions = read_instruction(path)
    metadata = parse_metadata(instructions, path)
    common_path = project_root.resolve() / "references/common-rules.md"
    common = read_instruction(common_path)
    return LoadedSkill(
        name=metadata.name,
        description=metadata.description,
        skill_path=path,
        common_rules_path=common_path,
        common_rules=common,
        instructions=instructions,
        fingerprint=sha256(instructions.encode()).hexdigest(),
        common_rules_fingerprint=sha256(common.encode()).hexdigest(),
    )
