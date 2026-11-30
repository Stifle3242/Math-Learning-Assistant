"""Validated course metadata; source authority remains in common-rules.md."""

from pydantic import BaseModel, ConfigDict, Field


class CourseContext(BaseModel):
    """One course, with a required primary textbook and optional source metadata."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    course_name: str = Field(default="试用课程", min_length=1)
    primary_textbook: str = Field(min_length=1)
    teacher_materials: list[str] = Field(default_factory=list)
    user_reported_teacher_instructions: str = ""
    syllabus: str = ""
    supplementary_textbooks: list[str] = Field(default_factory=list)

    def reference_json(self) -> str:
        """Serialize primary course context without unsolicited supplementary data."""
        return self.model_dump_json(exclude={"supplementary_textbooks"})
