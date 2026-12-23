"""semverlite - a small, dependency-free Semantic Versioning toolkit.

This is TestGarden's M2 target package: an original, self-contained Python
library used as the subject for generated tests. Public API:

- :func:`parse` / :class:`Version` - strict semver 2.0.0 parsing and ordering
- :func:`compare`, :func:`latest` - precedence comparison and selection
- :class:`Constraint`, :func:`satisfies` - caret/tilde/comparison constraints
  with ``||`` alternatives

The module docstrings of :mod:`semverlite.version` and
:mod:`semverlite.constraints` spell out the exact rules, including the
deliberate deviations from npm's range syntax.
"""

from .constraints import (
    Comparator,
    Constraint,
    InvalidConstraintError,
    parse_constraint,
    satisfies,
)
from .version import InvalidVersionError, Version, compare, latest, parse

__all__ = [
    "Comparator",
    "Constraint",
    "InvalidConstraintError",
    "InvalidVersionError",
    "Version",
    "compare",
    "latest",
    "parse",
    "parse_constraint",
    "satisfies",
]

__version__ = "0.1.0"