"""tg-0011 — the '*' wildcard matches every version, alone and in alternatives.

Acceptance: ``*`` satisfies any version (including prereleases); ``*`` inside an
alternative still matches.
"""
from semverlite import satisfies


def test_star_matches_any():
    assert satisfies("0.0.0", "*")
    assert satisfies("1.2.3", "*")
    assert satisfies("99.0.0", "*")


def test_star_in_alternative():
    assert satisfies("1.2.3", "* || ^2.0.0")
    assert satisfies("2.5.0", "* || ^2.0.0")


def test_star_matches_prerelease():
    assert satisfies("1.0.0-beta.1", "*")