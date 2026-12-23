"""Existing M2 tests for semverlite versions.

The suite intentionally covers the main happy paths only; edge cases and
error handling are left untested so the M3 Scout can discover them.
"""

from semverlite import Version, compare, parse


def test_parse_simple_version():
    version = parse("1.2.3")
    assert (version.major, version.minor, version.patch) == (1, 2, 3)
    assert version.prerelease == ()
    assert version.build == ""


def test_parse_prerelease_and_build():
    version = parse("1.2.3-beta.1+build.5")
    assert version.prerelease == ("beta", 1)
    assert version.build == "build.5"


def test_compare_orders_core_components():
    assert compare(parse("1.2.3"), parse("1.2.4")) < 0
    assert compare(parse("1.3.0"), parse("1.2.9")) > 0
    assert compare(parse("2.0.0"), parse("1.9.9")) > 0
    assert compare(parse("1.2.3"), parse("1.2.3")) == 0


def test_compare_ignores_build_metadata():
    assert compare(parse("1.2.3+a"), parse("1.2.3+b")) == 0


def test_str_round_trip():
    text = "1.2.3-alpha.1+exp.sha.5114f85"
    assert str(parse(text)) == text


def test_version_is_constructible_directly():
    version = Version(0, 1, 0)
    assert str(version) == "0.1.0"
    assert compare(version, parse("0.1.0")) == 0