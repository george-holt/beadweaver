'use strict';

/*
 * The explainer film's hello app (spec.js: "Hello, visitor"), piece 1 (Parse arguments) as its scripted session commits it
 * (bw-harn): a working hello.py (argparse: --name, --lang, --bye) and test_args.py with six tests. The verify gate then runs
 * `python -m pytest -q` in the bead's worktree, so the decision screen's Checks shows a real count and duration.
 * Python with pytest on PATH is needed for the take (docs/demos/explainer/README.md).
 */

const HELLO_PY = `import argparse

GREETINGS = {"en": "Hello", "fr": "Bonjour", "es": "Hola"}
FAREWELLS = {"en": "Goodbye", "fr": "Au revoir", "es": "Adios"}


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="Greet a visitor.")
    parser.add_argument("--name", default="world", help="who to greet")
    parser.add_argument("--lang", default="en", help="en, fr or es")
    parser.add_argument("--bye", metavar="NAME", help="see NAME off instead of greeting")
    return parser.parse_args(argv)


def message(args):
    lang = args.lang if args.lang in GREETINGS else "en"
    if args.bye:
        return f"{FAREWELLS[lang]}, {args.bye}!"
    return f"{GREETINGS[lang]}, {args.name}!"


if __name__ == "__main__":
    print(message(parse_args()))
`;

const TEST_ARGS_PY = `from hello import message, parse_args


def test_defaults():
    args = parse_args([])
    assert (args.name, args.lang, args.bye) == ("world", "en", None)


def test_name():
    assert parse_args(["--name", "Ada"]).name == "Ada"


def test_lang():
    assert parse_args(["--lang", "fr"]).lang == "fr"


def test_bye():
    assert parse_args(["--bye", "Ada"]).bye == "Ada"


def test_greeting_with_no_arguments():
    assert message(parse_args([])) == "Hello, world!"


def test_greeting_by_name_in_french():
    assert message(parse_args(["--name", "Ada", "--lang", "fr"])) == "Bonjour, Ada!"
`;

/** The verify gate command: relative, so the decision screen shows no path into the Beadweaver checkout. */
const GATE_COMMAND = 'python -m pytest -q';

module.exports = { HELLO_PY, TEST_ARGS_PY, GATE_COMMAND };
