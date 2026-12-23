"""tg-0006 — latest() selects the highest-precedence version.

Acceptance: returns the maximum; accepts strings and Version objects; an empty
iterable raises ``ValueError``; a build-only tie resolves to the first maximum
encountered.
"""
import pytest

from semverlite import Version, latest, parse


def test_returns_highest():
    assert latest(["1.2.3", "1.0.0", "1.3.0", "0.9.0"]) == parse("1.3.0")


def test_accepts_version_objects_and_strings():
    assert latest([parse("1.0.0"), "2.0.0", Version(1, 5, 0)]) == parse("2.0.0")


def test_prefers_release_over_prerelease():
    assert latest(["1.0.0-rc.1", "1.0.0"]) == parse("1.0.0")


def test_empty_raises_value_error():
    with pytest.raises(ValueError):
        latest([])


def test_build_only_tie_returns_first():
    result = latest(["1.0.0+a", "1.0.0+b"])
    assert result == parse("1.0.0+a")
    assert str(result) == "1.0.0+a"