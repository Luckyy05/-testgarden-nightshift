"""tg-0012 — constraints accept prereleases; the public constraint API surface.

Acceptance: prerelease constraints compare by precedence; ``parse_constraint``
returns a ``Constraint``; ``Constraint.satisfies`` accepts a ``Version``; a
``Comparator`` can be used directly; ``str``/``repr`` round-trip.
"""
from semverlite import (
    Comparator,
    Constraint,
    parse,
    parse_constraint,
    satisfies,
)


def test_prerelease_constraint_by_precedence():
    assert satisfies("1.2.3-beta.1", ">=1.2.3-alpha.1")
    assert not satisfies("1.2.3-alpha", ">=1.2.3-alpha.1")
    assert satisfies("1.2.3", ">=1.2.3-alpha.1")


def test_caret_with_prerelease():
    assert satisfies("1.2.3-alpha.1", "^1.2.3-alpha.1")
    assert not satisfies("2.0.0", "^1.2.3-alpha.1")


def test_parse_constraint_returns_constraint():
    constraint = parse_constraint(">=1.0.0")
    assert isinstance(constraint, Constraint)
    assert constraint.satisfies("1.5.0")


def test_constraint_satisfies_with_version_object():
    constraint = Constraint("^1.0.0")
    assert constraint.satisfies(parse("1.2.3"))
    assert not constraint.satisfies(parse("2.0.0"))


def test_comparator_used_directly():
    comparator = Comparator(">", parse("1.0.0"))
    assert comparator.satisfies(parse("1.0.1"))
    assert not comparator.satisfies(parse("1.0.0"))


def test_constraint_str_and_repr():
    constraint = Constraint(">=1.0.0")
    assert str(constraint) == ">=1.0.0"
    assert repr(constraint) == "Constraint('>=1.0.0')"