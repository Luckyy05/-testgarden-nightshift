"""tg-0010 — ordering operators and combined comparators behave by precedence.

Acceptance: ``>``, ``<``, ``>=``, ``<=`` compare correctly; multiple comparators
are ANDed; an operator may stand alone before its version (``>= 1.0.0``).
"""
from semverlite import satisfies


def test_greater_than():
    assert satisfies("1.2.4", ">1.2.3")
    assert not satisfies("1.2.3", ">1.2.3")


def test_less_than():
    assert satisfies("1.2.2", "<1.2.3")
    assert not satisfies("1.2.3", "<1.2.3")


def test_gte_lte_boundaries():
    assert satisfies("1.2.3", ">=1.2.3")
    assert satisfies("1.2.3", "<=1.2.3")
    assert not satisfies("1.2.2", ">=1.2.3")
    assert not satisfies("1.2.4", "<=1.2.3")


def test_combined_comparators_are_anded():
    assert satisfies("1.5.0", ">=1.2.3 <2.0.0")
    assert not satisfies("2.0.0", ">=1.2.3 <2.0.0")
    assert not satisfies("1.2.2", ">=1.2.3 <2.0.0")


def test_operator_standalone_with_space():
    assert satisfies("1.5.0", ">= 1.0.0")
    assert not satisfies("0.9.0", ">= 1.0.0")


def test_exact_with_equals_operator():
    assert satisfies("1.2.3", "=1.2.3")
    assert not satisfies("1.2.4", "=1.2.3")