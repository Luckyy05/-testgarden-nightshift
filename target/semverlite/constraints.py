"""Constraint parsing and satisfaction for semver-lite.

An original, documented subset of the npm-style range syntax::

    constraint  := alternative ( '||' alternative )*
    alternative := '*' | comparator (WS+ comparator)*
    comparator  := operator? version
    operator    := '=' | '>' | '>=' | '<' | '<=' | '^' | '~'
    version     := NUM ( '.' NUM ( '.' NUM )? )? ( '-' prerelease )?

Rules (deliberate deviations from npm are noted):

- A comparator without an operator is an exact match on the zero-padded
  version: ``1.2`` means ``=1.2.0``. There are no x-ranges; ``*`` (alone in
  an alternative) matches every version.
- ``^`` raises the leftmost non-zero component: ``^1.2.3`` is
  ``>=1.2.3 <2.0.0``, ``^0.2.3`` is ``>=0.2.3 <0.3.0``, ``^0.0.3`` is
  ``>=0.0.3 <0.0.4`` (and ``^0.0.0`` is ``>=0.0.0 <0.0.1``).
- ``~`` bumps the lowest specified component: ``~1.2.3`` and ``~1.2`` are
  ``>=... <1.3.0``; ``~1`` is ``>=1.0.0 <2.0.0``.
- Missing components are zero: ``>=1.2`` means ``>=1.2.0``.
- Whitespace separates comparators; an operator may stand alone before its
  version (``>= 1.2.3``).
- Build metadata is not allowed in constraints.
- Unlike npm, prerelease versions are not excluded from ranges: a
  prerelease satisfies a comparator when its precedence does.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Union

from .version import InvalidVersionError, Version, compare, parse, parse_prerelease

__all__ = [
    "Comparator",
    "Constraint",
    "InvalidConstraintError",
    "parse_constraint",
    "satisfies",
]

_OPERATORS = ("^", "~", ">=", "<=", ">", "<", "=")
_OPERATOR_RE = re.compile(r"^(>=|<=|>|<|\^|~|=)")
_VERSION_PART_RE = re.compile(r"^(0|[1-9][0-9]*)$")


class InvalidConstraintError(ValueError):
    """Raised for text that is not a valid semver-lite constraint."""


def _parse_constraint_version(text: str) -> Version:
    """Parse a constraint version: 1-3 numeric parts plus optional prerelease.

    Build metadata is refused; a prerelease requires all three components.
    """
    if "+" in text:
        raise InvalidConstraintError(f"build metadata is not allowed in constraints: {text!r}")
    core_text, dash, prerelease_text = text.partition("-")
    parts = core_text.split(".")
    if not 1 <= len(parts) <= 3:
        raise InvalidConstraintError(f"{text!r} does not have 1 to 3 numeric components")
    for part in parts:
        if not _VERSION_PART_RE.match(part):
            raise InvalidConstraintError(f"invalid version component {part!r} in constraint {text!r}")
    numbers = [int(part) for part in parts]
    while len(numbers) < 3:
        numbers.append(0)
    prerelease: tuple = ()
    if dash:
        if len(parts) != 3:
            raise InvalidConstraintError(f"prerelease in constraint {text!r} requires a full version")
        try:
            prerelease = parse_prerelease(prerelease_text)
        except InvalidVersionError as error:
            raise InvalidConstraintError(str(error)) from error
    return Version(numbers[0], numbers[1], numbers[2], prerelease)


def _caret_upper(bound: Version) -> Version:
    """The exclusive caret upper bound: raise the leftmost non-zero component."""
    if bound.major > 0:
        return Version(bound.major + 1, 0, 0)
    if bound.minor > 0:
        return Version(0, bound.minor + 1, 0)
    return Version(0, 0, bound.patch + 1)


def _tilde_upper(bound: Version, specified_parts: int) -> Version:
    """The exclusive tilde upper bound: bump the lowest specified component."""
    if specified_parts <= 1:
        return Version(bound.major + 1, 0, 0)
    return Version(bound.major, bound.minor + 1, 0)


@dataclass(frozen=True)
class Comparator:
    """One operator-plus-version test, e.g. ``>=1.2.3`` or ``^1.2``.

    ``specified_parts`` records how many numeric components the written
    version had (1-3); the tilde upper bound depends on it.
    """

    operator: str
    version: Version
    specified_parts: int = 3

    def satisfies(self, version: Version) -> bool:
        order = compare(version, self.version)
        if self.operator == "=":
            return order == 0
        if self.operator == ">":
            return order > 0
        if self.operator == ">=":
            return order >= 0
        if self.operator == "<":
            return order < 0
        if self.operator == "<=":
            return order <= 0
        if order < 0:
            return False
        if self.operator == "^":
            return compare(version, _caret_upper(self.version)) < 0
        if self.operator == "~":
            return compare(version, _tilde_upper(self.version, self.specified_parts)) < 0
        raise InvalidConstraintError(f"unknown operator {self.operator!r}")  # unreachable


def _parse_comparator(text: str) -> Comparator:
    match = _OPERATOR_RE.match(text)
    if match is None:
        operator, rest = "=", text
    else:
        operator, rest = match.group(1), text[match.end() :]
    if not rest:
        raise InvalidConstraintError(f"comparator {text!r} is missing a version")
    version = _parse_constraint_version(rest)
    specified_parts = len(rest.partition("-")[0].split("."))
    return Comparator(operator, version, specified_parts)


def _parse_alternative(text: str) -> tuple[Comparator, ...]:
    stripped = text.strip()
    if not stripped:
        raise InvalidConstraintError("constraint has an empty alternative")
    if stripped == "*":
        return ()  # no comparators: matches every version
    tokens = stripped.split()
    comparators: list[Comparator] = []
    index = 0
    while index < len(tokens):
        token = tokens[index]
        index += 1
        if token in _OPERATORS:
            if index >= len(tokens):
                raise InvalidConstraintError(f"operator {token!r} is missing a version")
            token += tokens[index]
            index += 1
        comparators.append(_parse_comparator(token))
    return tuple(comparators)


class Constraint:
    """A parsed constraint: one or more ``||``-separated alternatives."""

    def __init__(self, text: str) -> None:
        if not isinstance(text, str):
            raise InvalidConstraintError(
                f"constraint must be a string, got {type(text).__name__}"
            )
        if not text.strip():
            raise InvalidConstraintError("constraint is empty")
        self.text = text
        self.alternatives: tuple[tuple[Comparator, ...], ...] = tuple(
            _parse_alternative(part) for part in text.split("||")
        )

    def satisfies(self, version: Union[Version, str]) -> bool:
        """True when ``version`` satisfies every comparator of any alternative."""
        parsed = version if isinstance(version, Version) else parse(version)
        return any(
            all(comparator.satisfies(parsed) for comparator in alternative)
            for alternative in self.alternatives
        )

    def __str__(self) -> str:
        return self.text

    def __repr__(self) -> str:
        return f"Constraint({self.text!r})"


def parse_constraint(text: str) -> Constraint:
    """Parse ``text`` into a :class:`Constraint`."""
    return Constraint(text)


def satisfies(version: Union[Version, str], constraint: Union[Constraint, str]) -> bool:
    """Convenience: parse ``constraint`` when needed, then test ``version``."""
    parsed_constraint = constraint if isinstance(constraint, Constraint) else Constraint(constraint)
    return parsed_constraint.satisfies(version)