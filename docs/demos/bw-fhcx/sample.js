'use strict';
// bw-fhcx: the invented sample bead (an imaginary `wx` weather CLI, nothing to do with Beadweaver) shared by render.js and real-commit.js.
const ID = 'bw-wxfc';
const TITLE = 'Add a --units option to wx forecast';
const criteria = [
  '1. wx forecast <city> --units imperial reports temperature in °F and wind in mph.',
  '2. wx forecast <city> --units metric reports °C and km/h.',
  '3. -u behaves the same as --units.',
  '4. With no --units option, the output is byte-for-byte what it is today.',
  '5. Converted values are rounded to the nearest whole number: 0°C shows as 32°F, and 100 km/h shows as 62 mph.',
  '6. An unsupported value (for example --units kelvin) exits with code 2, prints an error to stderr that names the allowed values, and prints nothing to stdout.',
  '7. With --json, the numbers are converted the same way and the output includes a top-level "units" field.',
  '8. wx forecast --help lists --units, its two allowed values, and the default.',
  '9. New tests cover criteria 1-7, and the existing test suite still passes.',
].join('\n');
const evidence = [
  { criterion: 1, met: true, evidence: 'tests/test_forecast.py::test_imperial: Seattle prints 54°F and 11 mph for a 12°C, 18 km/h day (bw-wxfc).' },
  { criterion: 2, met: true, evidence: 'tests/test_forecast.py::test_metric prints °C and km/h.' },
  { criterion: 3, met: true, evidence: 'tests/test_forecast.py::test_short_flag: -u imperial output equals --units imperial output.' },
  { criterion: 4, met: true, evidence: "tests/test_forecast.py::test_default_unchanged compares stdout to a saved copy of today's output, byte for byte." },
  { criterion: 5, met: true, evidence: 'wx/format.py:convert, tests: 0°C -> 32°F and 100 km/h -> 62 mph.' },
  { criterion: 6, met: true, evidence: 'tests/test_forecast.py::test_bad_units: --units kelvin exits 2, stderr names metric and imperial, stdout empty.' },
  { criterion: 7, met: true, evidence: 'tests/test_forecast.py::test_json_units: converted numbers and "units": "imperial".' },
  { criterion: 8, met: true, evidence: 'wx forecast --help, exit 0: lists --units {metric,imperial}, default metric.' },
  { criterion: 9, met: true, evidence: 'pytest, exit 0, 41 passed (34 existing, 7 new); README.md usage shows one --units imperial example.' },
];
const summary = 'wx forecast now takes --units (short form -u) with metric or imperial. Conversion happens at display time only, in one pure function (wx/format.py:convert), so the API request and the cached responses stay metric. There is no config-file or environment default, and wx now and wx alerts are unchanged. (bw-wxfc)';
module.exports = { ID, TITLE, criteria, evidence, summary };
