# bw-fhcx: what a merged bead leaves in its commit

The sample is an invented bead, "Add a --units option to wx forecast", in an imaginary weather CLI called `wx`. It has
nothing to do with Beadweaver. Its data is in `sample.js`.

## The commit messages (a real run)

`real-commit.js` runs the real merge queue over real git in throwaway repositories, once with Stealth off and once with
Stealth on, and saves `git log -1 --format=%B` of the commit git recorded:

- [commit-real-stealth-off.txt](commit-real-stealth-off.txt)
- [commit-real-stealth-on.txt](commit-real-stealth-on.txt)

They are the same text except the bead id, `bw-wxfc`. The whole difference, word by word:

```
Add a --units option to wx forecast [-(bw-wxfc)-]
... stay metric. There is no config-file or environment default, and wx now and wx alerts are unchanged. [-(bw-wxfc)-]
- [x] wx forecast <city> --units imperial reports ... 12°C, 18 km/h [-day (bw-wxfc).-]{+day.+}
```

Stealth off (the whole message; the nine criteria are each `[x]` met or `[ ]` not met, then their evidence):

```
Add a --units option to wx forecast (bw-wxfc)

wx forecast now takes --units (short form -u) with metric or imperial. Conversion happens at display time only, in one pure function (wx/format.py:convert), so the API request and the cached responses stay metric. There is no config-file or environment default, and wx now and wx alerts are unchanged. (bw-wxfc)

## Acceptance criteria

- [x] wx forecast <city> --units imperial reports temperature in °F and wind in mph.: tests/test_forecast.py::test_imperial: Seattle prints 54°F and 11 mph for a 12°C, 18 km/h day (bw-wxfc).
- [x] wx forecast <city> --units metric reports °C and km/h.: tests/test_forecast.py::test_metric prints °C and km/h.
- [x] -u behaves the same as --units.: tests/test_forecast.py::test_short_flag: -u imperial output equals --units imperial output.
- [x] With no --units option, the output is byte-for-byte what it is today.: tests/test_forecast.py::test_default_unchanged compares stdout to a saved copy of today's output, byte for byte.
- [x] Converted values are rounded to the nearest whole number: 0°C shows as 32°F, and 100 km/h shows as 62 mph.: wx/format.py:convert, tests: 0°C -> 32°F and 100 km/h -> 62 mph.
- [x] An unsupported value (for example --units kelvin) exits with code 2, prints an error to stderr that names the allowed values, and prints nothing to stdout.: tests/test_forecast.py::test_bad_units: --units kelvin exits 2, stderr names metric and imperial, stdout empty.
- [x] With --json, the numbers are converted the same way and the output includes a top-level "units" field.: tests/test_forecast.py::test_json_units: converted numbers and "units": "imperial".
- [x] wx forecast --help lists --units, its two allowed values, and the default.: wx forecast --help, exit 0: lists --units {metric,imperial}, default metric.
- [x] New tests cover criteria 1-7, and the existing test suite still passes.: pytest, exit 0, 41 passed (34 existing, 7 new); README.md usage shows one --units imperial example.
```

With the "Put the summary and criteria in the commit message" box unticked, the commit is the subject line alone
(`Add a --units option to wx forecast`, with the id when Stealth is off) and a Stealth pull request has no body.

## The page in a real VS Code window

`npm run demo:commit-message` opens the real `DecisionPanel` in a downloaded VS Code and captures the window itself
([vscode/README.md](vscode/README.md)); it also types an edit, unticks the box and presses the real Merge button, and checks the
panel saved the edit and the choice before merging. The bead is a fixture held in memory, not a bead store.

![Stealth off, in VS Code](vscode/screenshots/01-stealth-off.png)
![Stealth on, in VS Code](vscode/screenshots/02-stealth-on.png)
![Edited and unticked, in VS Code](vscode/screenshots/03-edited-and-unticked.png)

## The pages (static renders, not a live window; superseded by the shots above)

`render.js` calls the shipped page renderers on the same sample and saves static HTML, with a faked dark theme, which headless
Chrome photographed. These show the layout, not a run.

Stealth off: the summary is editable, the box is ticked, the notice says the ids stay.

![Ready to merge, Stealth off](ready-stealth-off.png)

Stealth on: the summary box already has the id removed, and the notice says every bead id and any mention of Beadweaver
is removed. The read-only criteria cards still show the bead's own evidence text.

![Ready to merge, Stealth on](ready-stealth-on.png)

The box unticked:

![Ready to merge, box unticked](ready-send-nothing.png)

The Merge gate without an approval step (near the bottom):

![Gates page, Merge gate on automatic](gates-merge-automatic.png)
