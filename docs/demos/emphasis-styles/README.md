# Emphasis styles on the decision screen (bw-ysqd)

The explainer lights things with `HIGHLIGHT` (src/test/demo/beatCues.ts): a 3 px gold outline. The proposal is `EMPHASIS` (src/test/demo/emphasis.ts): dim the rest and a warm wash for a block, a highlighter swipe for text, a fading ring for a button. Captured by `npm run demo:emphasis` on the real decision panel (`renderDecisionPanel`, kind `ready`) under Dark Modern.

## Plain

No emphasis.

![Plain](screenshots/0-plain.png)

## Today: the Customer value paragraph

HIGHLIGHT (beatCues.ts): a 3 px solid #e5c07b outline, 3 px out, and an inset ring.

![Today: the Customer value paragraph](screenshots/1-today-block.png)

## Today: a criterion's claim

HIGHLIGHT (beatCues.ts): a 3 px solid #e5c07b outline, 3 px out, and an inset ring.

![Today: a criterion's claim](screenshots/1-today-text.png)

## Today: the Merge button

HIGHLIGHT (beatCues.ts): a 3 px solid #e5c07b outline, 3 px out, and an inset ring.

![Today: the Merge button](screenshots/1-today-button.png)

## Instead: the Customer value paragraph

Everything else at 40%; a warm 14% wash and a soft glow on the paragraph; no edge.

![Instead: the Customer value paragraph](screenshots/2-block.png)

## Instead: a criterion's claim

A highlighter swipe over the lower part of the words.

![Instead: a criterion's claim](screenshots/3-text.png)

## Instead: the Merge button, pulse starts (0 ms)

A ring that expands and fades, twice; a faint warm glow stays.

![Instead: the Merge button, pulse starts (0 ms)](screenshots/4-button-0ms.png)

## Instead: the Merge button, ring growing (450 ms)

A ring that expands and fades, twice; a faint warm glow stays.

![Instead: the Merge button, ring growing (450 ms)](screenshots/4-button-450ms.png)

## Instead: the Merge button, ring wide, fading (900 ms)

A ring that expands and fades, twice; a faint warm glow stays.

![Instead: the Merge button, ring wide, fading (900 ms)](screenshots/4-button-900ms.png)

## Instead: the Merge button, second pulse, ring small again (1500 ms)

A ring that expands and fades, twice; a faint warm glow stays.

![Instead: the Merge button, second pulse, ring small again (1500 ms)](screenshots/4-button-1500ms.png)

## Instead: the Merge button, after the pulse

What a held frame shows: the faint warm glow.

![Instead: the Merge button, after the pulse](screenshots/4-button-after.png)
