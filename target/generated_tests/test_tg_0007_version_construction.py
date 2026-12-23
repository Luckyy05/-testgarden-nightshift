"""tg-0007 — direct Version construction validates its fields.

Acceptance: a well-formed Version is stored as given; negative or non-integer
components, bool components, invalid build metadata, and invalid prerelease
identifiers raise ``InvalidVersionError``.
"""
import pytest

from semverlite import InvalidVersionError, Version


def test_valid_construction_stores_fields():
    version = Version(1, 2, 3, ("rc", 1), "build.5")
    assert (version.major, version.minor, version.patch) == (1, 2, 3)
    assert version.prerelease == ("rc", 1)
    assert version.build == "build.5"


def test_defaults():
    version = Version(0, 0, 1)
    assert version.prerelease == ()
    assert version.build == ""


@pytest.mark.parametrize(
    "kwargs",
    [
        dict(major=-1, minor=0, patch=0),
        dict(major=0, minor=-2, patch=0),
        dict(major=0, minor=0, patch=-3),
        dict(major=True, minor=0, patch=0),
        dict(major=1.5, minor=0, patch=0),
        dict(major=1, minor=0, patch=0, build="inv@lid"),
        dict(major=1, minor=0, patch=0, prerelease=("a_b",)),
        dict(major=1, minor=0, patch=0, prerelease=(-1,)),
    ],
)
def test_invalid_construction_raises(kwargs):
    with pytest.raises(InvalidVersionError):
        Version(**kwargs)