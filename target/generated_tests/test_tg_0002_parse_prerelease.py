"""tg-0002 — parse_prerelease() splits and validates prerelease identifiers.

Acceptance: numeric ids (without leading zeros) become ``int``, alphanumeric ids
stay ``str``; empty/malformed input raises ``InvalidVersionError``.
"""
import pytest

from semverlite import InvalidVersionError
from semverlite.version import parse_prerelease


def test_numeric_ids_become_int_alphanumeric_stay_str():
    assert parse_prerelease("alpha.1.beta.2") == ("alpha", 1, "beta", 2)


def test_single_numeric_id():
    assert parse_prerelease("1") == (1,)


def test_single_alpha_id():
    assert parse_prerelease("rc") == ("rc",)


def test_hyphen_identifier_is_allowed():
    assert parse_prerelease("x-y") == ("x-y",)


def test_zero_is_a_valid_numeric_id():
    assert parse_prerelease("0") == (0,)


@pytest.mark.parametrize(
    "bad", ["", "alpha..1", "01", "a_b", "alpha.", ".alpha", "1.02", "al pha"]
)
def test_parse_prerelease_rejects_invalid(bad):
    with pytest.raises(InvalidVersionError):
        parse_prerelease(bad)