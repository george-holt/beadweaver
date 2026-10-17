# Fonts

`IBMPlexSans-SemiBold.woff2` is the unmodified file from `@ibm/plex-sans@1.1.0`
(`fonts/complete/woff2/IBMPlexSans-SemiBold.woff2` in that npm package), shipped with its
`LICENSE.txt` beside it (OFL-1.1). Don't subset or convert it: IBM Plex is an OFL Reserved Font
Name ("Plex"), and a modified/subset file would have to be renamed under that licence.

`src/test/suite/views/beadweaverMark.test.ts` checks this file's SHA-256 against the npm
package's, so re-fetching it from `@ibm/plex-sans@1.1.0` (e.g. `npm pack @ibm/plex-sans@1.1.0`)
reproduces the same bytes.
