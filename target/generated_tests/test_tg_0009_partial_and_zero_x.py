"""tg-0009 — partial versions are zero-padded; caret/tilde handle 0.x per spec.

Acceptance: ``^1`` == ``^1.0.0``; ``~1.2`` pads the patch; ``^0.2.3`` stays
``<0.3.0``; ``^0.0.3`` stays ``<0.0.4``; ``~1`` bumps the major; ``~0.2.3``
stays ``<0.3.0``; ``>=1.2`` pads to ``>=1.2.0``.
"""
from semverlite import satisfies


def test_partial_caret_pads_to_zero():
    assert satisfies("1.0.0", "^1")
    assert satisfies("1.9.9", "^1")
    assert not satisfies("2.0.0", "^1")


def test_partial_caret_minor():
    # caret bumps the leftmost non-zero component (the major), so ^1.2 is
    # >=1.2.0 <2.0.0 — 1.3.0 is inside that range, 2.0.0 is not.
    assert satisfies("1.2.0", "^1.2")
    assert satisfies("1.3.0", "^1.2")
    assert not satisfies("2.0.0", "^1.2")


def test_partial_tilde_pads_patch():
    assert satisfies("1.2.0", "~1.2")
    assert satisfies("1.2.9", "~1.2")
    assert not satisfies("1.3.0", "~1.2")


def test_partial_tilde_major_only():
    assert satisfies("1.0.0", "~1")
    assert satisfies("1.9.9", "~1")
    assert not satisfies("2.0.0", "~1")


def test_caret_zero_minor():
    assert satisfies("0.2.3", "^0.2.3")
    assert satisfies("0.2.9", "^0.2.3")
    assert not satisfies("0.3.0", "^0.2.3")


def test_caret_zero_zero_patch():
    assert satisfies("0.0.3", "^0.0.3")
    assert not satisfies("0.0.4", "^0.0.3")


def test_caret_all_zero():
    assert satisfies("0.0.0", "^0.0.0")
    assert not satisfies("0.0.1", "^0.0.0")


def test_tilde_zero_minor():
    assert satisfies("0.2.3", "~0.2.3")
    assert satisfies("0.2.9", "~0.2.3")
    assert not satisfies("0.3.0", "~0.2.3")


def test_partial_ge_pads():
    assert satisfies("1.2.0", ">=1.2")
    assert not satisfies("1.1.9", ">=1.2")