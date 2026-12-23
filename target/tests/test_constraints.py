"""Existing M2 tests for semverlite constraints.

The suite intentionally covers the main happy paths only; edge cases and
error handling are left untested so the M3 Scout can discover them.
"""

from semverlite import Constraint, satisfies


def test_satisfies_exact_version():
    assert satisfies("1.2.3", "1.2.3")
    assert not satisfies("1.2.4", "1.2.3")


def test_caret_constraint():
    assert satisfies("1.2.3", "^1.2.3")
    assert satisfies("1.9.0", "^1.2.3")
    assert not satisfies("2.0.0", "^1.2.3")


def test_tilde_constraint():
    assert satisfies("1.2.9", "~1.2.3")
    assert not satisfies("1.3.0", "~1.2.3")


def test_range_constraint():
    assert satisfies("1.5.0", ">=1.2.3 <2.0.0")
    assert not satisfies("2.5.0", ">=1.2.3 <2.0.0")


def test_alternatives_and_constraint_object():
    assert satisfies("3.0.0", "^1.0.0 || ^3.0.0")
    assert Constraint(">=1.0.0").satisfies("1.0.1")