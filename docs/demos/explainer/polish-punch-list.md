# Explainer film: wording that needs new audio (bw-pekz)

The film still uses the user's 2026-11-30 recording (`explainer v3.wav`); `script.md` is unchanged, because any edit to a
beat's words makes its recorded cut stale (`voiceover.json` is keyed to the script). These are the places where the words read
awkwardly aloud, found by reading the script against the film. **Not heard against the recording**: the user judges each, and
rerecords only the beats they accept. Beat numbers are the film's (`film-plan.json`, `film-pacing.json`), not the section numbers.

After a rerecord: edit `script.md`, then `node scripts/demo/explainer/align.js --cold-open --wav "<path>"` and
`npm run demo:explainer -- --assemble <take-dir> --review` (README "The user's recorded voice").

| Beat | Now | Suggested | Why |
|---|---|---|---|
| 6 | "The Microsoft researchers looked deeply into problems and coping strategies." | "The Microsoft researchers studied the problems, and how people cope." | "looked deeply into problems" is vague, and the line is the weakest in the section 2 hand-off to the five things. |
| 7 | "You can dive deep and make a very detailed plan yourself, or leave it to the agent, it's up to you." | "You can dive deep and write a very detailed plan yourself, or leave it to the agent. It's up to you." | A comma splice: the read has to run two sentences together. |
| 10 | "...each with criteria that remind our intrepid AI what the customer actually needs, including the line you just added." | "...each with criteria that tell the building agent what the customer needs, including the line you just added." | "remind" is wrong (the agent was never told); "intrepid AI" is the only joke in the section and breaks the dry tone the script asks for. |
| 11 | "...prevents the agent from latching on to an old idea from the chat that you rejected early in the design discussion." | "...prevents the agent from latching on to an idea you rejected early in the chat." | Three clauses stacked on "old idea"; about 4 s shorter, and it ends on the point. |
| 13 | "Three pieces start; the other five wait on them, because we planned it that way." | Drop "because we planned it that way", or say something plainer: "...the other five wait until their blockers are done." | The user's review of the polished film asked for it out: it sounds cheeky, and the next sentence ("The plan decides the order") already says it. (bw-xnsz: done, cut from the recording itself, `npm run demo:voiceover-edits`) |
| 14 | "Running in parallel takes Boundaries." | "Running in parallel needs Boundaries." | "takes" reads as a mistake beside "Awareness" and "Steering", which use "needs". |
| 15 | "...it can't merge its work without your approval. (beat 0.5) Or format your entire computer." | "...it can't merge its work without your approval, and it can't format your entire computer." | "Or format..." has no verb of its own after the pause; the joke lands better with one. |
| 18 | "The AI keeps track but it doesn't get to tick its own boxes." | "The AI keeps track, but it doesn't get to tick its own boxes." | A missing comma that the read stumbles on. |
| 20 | "...the best research we have today, and our own experiences." | "...the best research we have today, and with our own experience." | "aligns with ... and our own experiences" is ungrammatical (aligns with research and experiences). |

## Words and pictures that disagree (to resolve)

| Where | The words | The picture | Options |
|---|---|---|---|
| Awareness beat ([script.md](script.md) "Screen (5:01–5:14)", narration "Working, done, or waiting for you") | Three states: Working, Done, Needs the user. Steps and lighting (`sections457.js`, `assemble.js`) follow the same three, in that order. | The Now board the film shows has four columns: Needs the user, **Queued**, Working, Done (the five waiting pieces sit under Queued, the middle column, in every frame of the board). | Either (a) name the fourth state in the narration ("Working, queued, done, or waiting for you"), which needs a new recording of this beat and a `Queued` lighting step, or (b) keep three states in the words and decide the Queued column is background that the film does not call out, and say so here. Not decided; a user call. |

## Pictures that match the words (checked against the script's steps and the plan)

`node --test scripts/demo/explainer/sections23.test.js scripts/demo/explainer/sections457.test.js` (the cue tests) pass: every phrase a take
acts on is still spoken, in order. The visual changes this bead made are in the bead's handoff.
