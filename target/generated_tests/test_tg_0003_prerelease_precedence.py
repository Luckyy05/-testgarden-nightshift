"""tg-0003 — prerelease precedence follows the semver 2.0.0 rules.

Acceptance: a release outranks its prerelease; numeric identifiers rank below
alphanumeric ones; a shorter identifier list ranks below a longer one when every
preceding identifier is equal; alphanumeric ids compare lexicographically and
numeric ids numerically.
"""
from semverlite import compare, parse


def test_release_outranks_prerelease():
    assert compare(parse("1.0.0-rc.1"), parse("1.0.0")) < 0
    assert compare(parse("1.0.0"), parse("1.0.0-rc.1")) > 0


def test_numeric_ranks_below_alphanumeric():
    assert compare(parse("1.0.0-1"), parse("1.0.0-alpha")) < 0
    assert compare(parse("1.0.0-alpha"), parse("1.0.0-1")) > 0


def test_shorter_prefix_ranks_below_longer():
    assert compare(parse("1.0.0-alpha"), parse("1.0.0-alpha.1")) < 0
    assert compare(parse("1.0.0-alpha.1"), parse("1.0.0-alpha")) > 0


def test_numeric_identifiers_compare_numerically():
    assert compare(parse("1.0.0-2"), parse("1.0.0-10")) < 0


def test_alphanumeric_compare_lexicographically():
    assert compare(parse("1.0.0-alpha"), parse("1.0.0-beta")) < 0
    assert compare(parse("1.0.0-beta"), parse("1.0.0-alpha")) > 0


def test_full_precedence_chain():
    chain = [
        "1.0.0-alpha",
        "1.0.0-alpha.1",
        "1.0.0-alpha.beta",
        "1.0.0-beta",
        "1.0.0-beta.2",
        "1.0.0-beta.11",
        "1.0.0-rc.1",
        "1.0.0",
    ]
    parsed = [parse(value) for value in chain]
    for lower, higher in zip(parsed, parsed[1:]):
        assert compare(lower, higher) < 0