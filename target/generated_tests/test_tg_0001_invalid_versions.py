"""tg-0001 — parse() rejects malformed version strings.

Targets the untested error path of ``semverlite.version.parse``: strict rejection
of leading zeros, missing/extra components, whitespace, non-string input, and
malformed prerelease/build sections.

Acceptance: every invalid input raises ``InvalidVersionError``; a valid parse
still succeeds.
"""
import pytest

from semverlite import InvalidVersionError, parse


@pytest.mark.parametrize(
    "bad",
    [
        "",  # empty
        "1",  # missing minor+patch
        "1.2",  # missing patch
        "1.2.3.4",  # too many components
        "01.2.3",  # leading zero in major
        "1.02.3",  # leading zero in minor
        "1.2.03",  # leading zero in patch
        " 1.2.3",  # leading whitespace
        "1.2.3 ",  # trailing whitespace
        "1.2.3-",  # empty prerelease
        "1.2.3+",  # empty build
        "1.2.3-a_b",  # underscore not allowed in prerelease
        "1.2.3-01",  # leading zero in numeric prerelease id
        "1.2.3-alpha..1",  # empty prerelease identifier
        "1.2.3+inv@lid",  # invalid build character
        "v1.2.3",  # leading 'v'
        "1.2.x",  # non-numeric component
    ],
)
def test_parse_rejects_invalid(bad):
    with pytest.raises(InvalidVersionError):
        parse(bad)


@pytest.mark.parametrize("bad", [None, 123, 1.5, ["1.2.3"], object()])
def test_parse_rejects_non_string(bad):
    with pytest.raises(InvalidVersionError):
        parse(bad)


def test_invalid_version_error_is_value_error():
    assert issubclass(InvalidVersionError, ValueError)


def test_valid_parse_still_works():
    assert str(parse("1.2.3")) == "1.2.3"