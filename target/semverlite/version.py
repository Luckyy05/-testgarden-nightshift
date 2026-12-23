"""Version parsing, comparison, and ordering for semver-lite.

Implements the Semantic Versioning 2.0.0 precedence rules:

- A version is ``MAJOR.MINOR.PATCH`` with an optional ``-prerelease`` and/or
  ``+build`` suffix. Numeric components carry no leading zeros.
- Build metadata takes no part in precedence or equality.
- A version with a prerelease ranks below its release counterpart
  (``1.0.0-rc.1 < 1.0.0``).
- Prerelease identifiers compare left to right: numeric identifiers compare
  numerically, alphanumeric identifiers compare lexically (ASCII), numeric
  identifiers rank below alphanumeric ones, and when every preceding
  identifier is equal a shorter identifier list ranks below a longer one.

:func:`parse` is strict: surrounding whitespace, leading zeros, missing
components, and malformed prerelease or build identifiers are all rejected
with :exc:`InvalidVersionError`.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Union

__all__ = [
    "InvalidVersionError",
    "Version",
    "compare",
    "latest",
    "parse",
    "parse_prerelease",
]

PrereleaseId = Union[int, str]

_CORE_RE = re.compile(r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$")
_ALNUM_RE = re.compile(r"^[0-9A-Za-z-]+$")
_BUILD_RE = re.compile(r"^[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*$")


class InvalidVersionError(ValueError):
    """Raised for text that is not a valid semver-lite version."""


def parse_prerelease(text: str) -> tuple[PrereleaseId, ...]:
    """Split and validate a prerelease string into its identifiers.

    Numeric identifiers (without leading zeros) become ``int``; alphanumeric
    identifiers stay ``str``. An empty string, an empty identifier, or a
    character outside ``[0-9A-Za-z-]`` is rejected.
    """
    if not text:
        raise InvalidVersionError("prerelease section is empty")
    identifiers: list[PrereleaseId] = []
    for part in text.split("."):
        if not part:
            raise InvalidVersionError("prerelease has an empty identifier")
        if part.isascii() and part.isdigit():
            if part != str(int(part)):
                raise InvalidVersionError(
                    f"numeric prerelease identifier {part!r} has a leading zero"
                )
            identifiers.append(int(part))
        elif _ALNUM_RE.match(part):
            identifiers.append(part)
        else:
            raise InvalidVersionError(f"invalid prerelease identifier {part!r}")
    return tuple(identifiers)


@dataclass(frozen=True, eq=False)
class Version:
    """One parsed semantic version.

    Prerelease identifiers are stored as ``int`` (numeric) or ``str``
    (alphanumeric); build metadata is kept verbatim but never affects
    precedence. Instances are immutable and compare by semver precedence,
    so versions differing only in build metadata are equal and hash alike.
    """

    major: int
    minor: int
    patch: int
    prerelease: tuple[PrereleaseId, ...] = ()
    build: str = ""

    def __post_init__(self) -> None:
        for name, value in (("major", self.major), ("minor", self.minor), ("patch", self.patch)):
            if isinstance(value, bool) or not isinstance(value, int) or value < 0:
                raise InvalidVersionError(f"{name} must be a non-negative integer, got {value!r}")
        for identifier in self.prerelease:
            if isinstance(identifier, bool) or not isinstance(identifier, (int, str)):
                raise InvalidVersionError(f"prerelease identifier {identifier!r} has an invalid type")
            if isinstance(identifier, int) and identifier < 0:
                raise InvalidVersionError(f"prerelease identifier {identifier!r} is negative")
            if isinstance(identifier, str) and not _ALNUM_RE.match(identifier):
                raise InvalidVersionError(f"invalid prerelease identifier {identifier!r}")
        if self.build and not _BUILD_RE.match(self.build):
            raise InvalidVersionError(f"invalid build metadata {self.build!r}")

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, Version):
            return NotImplemented
        return compare(self, other) == 0

    def __lt__(self, other: object) -> bool:
        if not isinstance(other, Version):
            return NotImplemented
        return compare(self, other) < 0

    def __le__(self, other: object) -> bool:
        if not isinstance(other, Version):
            return NotImplemented
        return compare(self, other) <= 0

    def __gt__(self, other: object) -> bool:
        if not isinstance(other, Version):
            return NotImplemented
        return compare(self, other) > 0

    def __ge__(self, other: object) -> bool:
        if not isinstance(other, Version):
            return NotImplemented
        return compare(self, other) >= 0

    def __hash__(self) -> int:
        # Build metadata is excluded, matching precedence semantics.
        return hash((self.major, self.minor, self.patch, self.prerelease))

    def __str__(self) -> str:
        text = f"{self.major}.{self.minor}.{self.patch}"
        if self.prerelease:
            text += "-" + ".".join(str(identifier) for identifier in self.prerelease)
        if self.build:
            text += f"+{self.build}"
        return text

    def __repr__(self) -> str:
        return f"Version({str(self)!r})"


def parse(text: str) -> Version:
    """Parse strict semver text into a :class:`Version`.

    Raises :exc:`InvalidVersionError` for anything that is not exactly
    ``MAJOR.MINOR.PATCH`` with optional ``-prerelease`` / ``+build``
    sections; no whitespace is tolerated.
    """
    if not isinstance(text, str):
        raise InvalidVersionError(f"version must be a string, got {type(text).__name__}")
    core_text, plus, build = text.partition("+")
    core, dash, prerelease_text = core_text.partition("-")
    if not _CORE_RE.match(core):
        raise InvalidVersionError(f"{text!r} is not a valid version")
    major, minor, patch = (int(part) for part in core.split("."))
    prerelease = parse_prerelease(prerelease_text) if dash else ()
    if plus and not _BUILD_RE.match(build):
        raise InvalidVersionError(f"invalid build metadata in {text!r}")
    return Version(major, minor, patch, prerelease, build)


def _compare_prerelease(
    left: tuple[PrereleaseId, ...], right: tuple[PrereleaseId, ...]
) -> int:
    if not left and not right:
        return 0
    if not left:
        return 1  # a release outranks its prerelease
    if not right:
        return -1
    for left_id, right_id in zip(left, right):
        left_numeric = isinstance(left_id, int)
        right_numeric = isinstance(right_id, int)
        if left_numeric and right_numeric:
            if left_id != right_id:
                return -1 if left_id < right_id else 1
        elif left_numeric:
            return -1  # numeric identifiers rank below alphanumeric ones
        elif right_numeric:
            return 1
        elif left_id != right_id:
            return -1 if left_id < right_id else 1
    if len(left) != len(right):
        return -1 if len(left) < len(right) else 1
    return 0


def compare(left: Version, right: Version) -> int:
    """Return -1, 0, or 1 by semver precedence; build metadata is ignored."""
    if not isinstance(left, Version) or not isinstance(right, Version):
        raise TypeError("compare() expects two Version instances")
    pairs = ((left.major, right.major), (left.minor, right.minor), (left.patch, right.patch))
    for left_part, right_part in pairs:
        if left_part != right_part:
            return -1 if left_part < right_part else 1
    return _compare_prerelease(left.prerelease, right.prerelease)


def latest(versions: Iterable[Union[Version, str]]) -> Version:
    """Return the highest-precedence version; strings are parsed first.

    Raises :exc:`ValueError` when the iterable is empty. Ties in precedence
    (different build metadata) resolve to the first maximum encountered.
    """
    parsed = [item if isinstance(item, Version) else parse(item) for item in versions]
    if not parsed:
        raise ValueError("latest() requires at least one version")
    best = parsed[0]
    for candidate in parsed[1:]:
        if compare(candidate, best) > 0:
            best = candidate
    return best