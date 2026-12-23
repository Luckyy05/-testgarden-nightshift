"""tg-0005 — equality and hashing ignore build metadata; __eq__ rejects foreign types.

Acceptance: versions differing only in build metadata are equal and hash alike;
``==`` against a non-Version is False; ``repr`` is stable.
"""
from semverlite import parse


def test_build_ignored_in_equality():
    assert parse("1.2.3+a") == parse("1.2.3+b")


def test_build_ignored_in_hash():
    assert hash(parse("1.2.3+a")) == hash(parse("1.2.3+b"))


def test_eq_with_non_version_is_false():
    assert (parse("1.2.3") == "1.2.3") is False
    assert (parse("1.2.3") == 123) is False


def test_distinct_versions_not_equal():
    assert parse("1.2.3") != parse("1.2.4")


def test_repr_is_stable():
    assert repr(parse("1.2.3")) == "Version('1.2.3')"
    assert repr(parse("1.0.0-rc.1+x")) == "Version('1.0.0-rc.1+x')"