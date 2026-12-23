"""tg-0004 — Version ordering operators and sorted() use semver precedence.

Acceptance: ``<``, ``<=``, ``>``, ``>=`` reflect precedence and ``sorted()``
orders versions by precedence (build metadata ignored).
"""
from semverlite import parse


def test_lt_and_gt():
    assert parse("1.2.3") < parse("1.2.4")
    assert parse("2.0.0") > parse("1.9.9")


def test_le_and_ge_include_equal():
    assert parse("1.2.3") <= parse("1.2.3")
    assert parse("1.2.3") >= parse("1.2.3")


def test_le_is_false_when_greater():
    assert not (parse("1.2.4") <= parse("1.2.3"))


def test_sorted_uses_precedence():
    versions = [parse("1.0.0"), parse("0.1.0"), parse("1.0.0-rc.1"), parse("2.0.0")]
    ordered = sorted(versions)
    assert [str(version) for version in ordered] == [
        "0.1.0",
        "1.0.0-rc.1",
        "1.0.0",
        "2.0.0",
    ]


def test_prerelease_sorts_below_release():
    assert sorted([parse("1.0.0"), parse("1.0.0-rc.1")])[0] == parse("1.0.0-rc.1")