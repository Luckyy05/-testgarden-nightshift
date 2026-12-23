# semverlite — TestGarden target package (M2)

A small, original, dependency-free Python package that serves as TestGarden's
test target: strict Semantic Versioning 2.0.0 parsing and ordering, plus an
original caret/tilde/comparison constraint subset with `||` alternatives.

It is fully separate from the TypeScript agent code (`src/`, `test/`).

## Layout

- `semverlite/` — the package (`version.py`, `constraints.py`)
- `tests/` — the existing pytest suite (intentionally partial)
- `pytest.ini` — pytest configuration (`testpaths`, `pythonpath`)

## Setup and running the tests

Requires Python 3.10+ and pytest; no other dependencies:

    python -m pip install pytest
    cd target
    python -m pytest

## Status

The existing suite covers the main happy paths only. Edge cases (invalid
input, prerelease precedence, partial constraint versions, `latest`, the
error types) are deliberately left untested so the M3 Scout can discover
them.