"""tg-0008 — Constraint() rejects malformed constraint text.

Acceptance: each invalid constraint raises ``InvalidConstraintError``; a valid
constraint does not.
"""
import pytest

from semverlite import Constraint, InvalidConstraintError


@pytest.mark.parametrize(
    "bad",
    [
        "",  # empty
        "   ",  # whitespace only
        "1.2.3||",  # empty alternative after ||
        "||1.2.3",  # empty alternative before ||
        ">=1.0.0+build",  # build metadata not allowed
        ">=",  # operator with no version
        "~",  # operator with no version
        "^",  # operator with no version
        "1.x",  # non-numeric component (no x-ranges)
        ">=1.2-alpha",  # prerelease requires a full version
        ">=1.2.3.4",  # too many components
    ],
)
def test_constraint_rejects_invalid(bad):
    with pytest.raises(InvalidConstraintError):
        Constraint(bad)


def test_constraint_rejects_non_string():
    with pytest.raises(InvalidConstraintError):
        Constraint(123)


def test_invalid_constraint_error_is_value_error():
    assert issubclass(InvalidConstraintError, ValueError)


def test_valid_constraint_does_not_raise():
    assert Constraint(">=1.0.0").satisfies("1.0.0")