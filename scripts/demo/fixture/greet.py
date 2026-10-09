#!/usr/bin/env python3
"""Trivial demo CLI: prints a greeting. Exists only as test-workspace filler."""
import sys


def greet(name: str) -> str:
    return f"Hello, {name}!"


def main(argv: list[str]) -> int:
    name = argv[1] if len(argv) > 1 else "World"
    print(greet(name))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
