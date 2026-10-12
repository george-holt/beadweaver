# bw-hshj: Graph-tab capstone box, before and after

Evidence for [bw-hshj](../../decisions/archive/process.md) acceptance (the box is `.capstone` in the Dispatch panel's
Graph tab header; fix in commit bbf6ebe). The real `webview/dispatch` bundle was built from `bbf6ebe^` (before) and
from `main` (after), loaded in headless Chrome with a stubbed `acquireVsCodeApi` and VS Code theme variables, and fed
the synthetic fixture (`src/test/suite/dispatch/model/fixture.ts`) with epic `bw-e1`'s description replaced by a long
footprint glob with no spaces followed by a long sentence repeated 12 times. This is the page in isolation, not the
extension host in VS Code. Headless Chrome's minimum window is 500px, so the "360" shots are laid out at 512px.

Measured in the page (box = `.capstone`; text = rightmost client rect of its text nodes):

| viewport | before: box h / text right edge vs box right | after: box h / text right edge vs box right |
|---|---|---|
| 512 | 171px / 1059 vs 402, overflows | 84px / 389 vs 402, inside |
| 878 | 171px / 1059 vs 412, overflows | 84px / 398 vs 412, inside |
| 1378 | 137px / 1355 vs 912, overflows | 84px / 894 vs 912, inside |

Box height is 49% of before at the two narrower widths and 61% at 1378px, where the old box was already
shorter because the text had more room.
