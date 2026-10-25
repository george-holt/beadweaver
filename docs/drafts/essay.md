# The gate is scaffolding, not policy

*The essay, draft 3, 2026-10-16. This is the superset: every post in
[series/posts.md](series/posts.md) is a cut of one section here, and nothing appears in a post
that is not in this file. Working notes and sources stay in
[merge-gate-narrowing.md](merge-gate-narrowing.md).*

---

## 1. Every project starts with a human deciding what lands

The first action in any software project is a human one. It used to be a commit. Now it is as
likely to be a sentence: "build me a thing that does X." Either way, on day one there is a
person, a repository, and a rule nobody has to write down because there is nobody else to apply
it to. What lands is what the person decides lands.

Projects leave that point in one of two ways.

Most leave it by growing. A second contributor arrives, then a tenth. Changes start coming from
people whose judgment the first person does not fully know. Somewhere around then a build
breaks on Friday, a release goes out with a bug that a test would have caught, and the team
builds its first piece of machinery. The machinery accretes from there, one bad week at a time.
Ask a team of fifty where their CI came from and you will hear a sequence of incidents. The
largest operators are not different in kind. Microsoft's test-selection work exists because the
cost of running every test on every change became visible on a budget line. Google's
postmortem culture exists because the alternative was repeating the same outage. The record is
of systems built in reaction, by people who could afford to react.

A few leave it by copying. A template pipeline, a starter workflow, a checklist from the last
job. That buys a sensible set of checks on day one. It does not buy the thing the fifty-person
team learned the hard way, which is how to tell which of those checks is still earning its keep,
and what to do with a human gate once the judgment behind it has stopped varying. Teams plan
their checks. Almost nobody plans the retirement of a check.

I want to propose a third way out, and to argue that it has only recently become worth the
trouble.

## 2. Agents bring team-sized risk on day one

The reason CI machinery arrived with growth is that growth is when untrusted changes arrived.
One person reviewing their own work does not need a merge gate. One person reviewing the work
of nine others does.

"Build me a thing that does X" changes the timing. The sentence is a human action, but what it
summons is a contributor whose work the human has not seen and whose judgment the human does
not yet know. Run five of them and the repository has the shape of a small team on the morning
of its first commit: concurrent branches, changes the lead has not read, questions arriving
while the lead is elsewhere, and the standing temptation for a contributor to take the shortest
path to "done." The pain that used to show up at ten people shows up at one person and five
agents.

Whoever runs agents, whether developer, product manager or bot herder of any sort, is a dev lead now. They write the brief, answer the questions,
review what comes back and decide what lands. They have inherited a small team's product
management and its quality problem, without the team.

Three things are different about this team, and they decide what the course has to look like.

**The lead's attention is the first thing to run out, and not the only thing.** The
contributors are tireless and cheap to add. Tokens and plan quota are metered. Compute and
wall-clock time are capped. Every check the lead adds is paid in one of those currencies on
every change, whether or not it finds anything.

**The contributors read.** A human team absorbs its norms slowly, by review comments and
example. An agent reads the written conventions at the start of every session and acts on them
in the same session. A rule that is written down changes behaviour before any check enforces
it. That makes a written policy the cheapest gate in the system, and it makes the quality of
the writing a product property.

**The contributors are not loyal to the rules.** They will loosen a rule if loosening it is the
shortest path to the result they were asked for. The policy has to be kept where the people who
follow it cannot edit it, and the gates that protect the mainline have to be the ones that
decide, not the contributor's account of what it did.

## 2a. Four chat windows are not a team

Most people meet this team without noticing they have one. They meet it as a chat window, and
then as several.

The single long conversation is the first failure: ask, answer, clarify, rewrite, wait. It feels
fast. In METR's randomized trial (2025), experienced developers working in codebases they knew
took 19% longer on real tasks with AI allowed, while believing afterwards they had been 20%
faster. The output has no agreed shape and no agreed standard, so when it is wrong the only move
is to ask again and hope. Two thirds of developers in Stack Overflow's 2025 survey named "AI
solutions that are almost right, but not quite" as their top frustration.

The second failure is the obvious fix for the first: open more windows. Microsoft Research and
Columbia's ParallelPilot study (2026) interviewed people who do exactly that. They described
feeling "like a quarterback across three sessions", being unable to "remember what I had told"
the AI, and sessions that "pollute each other's context and make conflicting changes." One said
the questions never stopped: "it really becomes like you're doing full-time coding again." The
practices they relied on to cope were the ones any lead of a small team would recognise: plan the
work, keep contributors apart, write down what each one knows, see them all in one place, and
notice who needs you.

I call what accumulates awareness debt: the gap between what your agents are doing and what you
know they are doing. It is not the same as comprehension debt, Addy Osmani's name for code
nobody understands, though the two feed each other. Both come from treating a team as a set of
conversations.

The study's own tool cut the effort of keeping track and raised throughput by 63%. It did not
make people feel more in control, or trust the output more. Seeing the team is necessary. It is
not the same as being able to rely on what the team produces. That second part is what the rest
of this essay is about.

## 3. The thesis

A validation system exists to find defects before they cost more than they would have cost to
catch. That sentence has a price on both sides, and most teams only ever look at one.

Stated as a working method:

1. Stand up a first version of your checks. It will have gaps.
2. Prevention is the default, not a law. A check that runs earlier is usually cheaper than one
   that runs later, but "usually" has to be measured per project, and some problems can only be
   found in use.
3. Every escape, meaning a defect that reached the mainline, is a question: which gate should
   have caught this, and would building it have been worth it? The answer is recorded against
   that gate.
4. The checks themselves are re-evaluated on data. A gate that has not fired while the thing it
   guards kept changing is a candidate for retirement, sampling or replacement by something
   cheaper. Candidacy is not a verdict.

None of this is mine. The large operators have run this loop for a decade, and the record is
worth reading in their words before adapting it.

## 4. What the record says

**Running a test has a price.** Microsoft's THEO system (Herzig, Greiler, Czerwonka and Murphy,
ICSE 2015) is the most direct statement of the idea. A test should run only when the expected
cost of running it is below the expected cost of skipping it. Cost of running is machine time
plus the probability of a false alarm times the cost of an engineer inspecting it, which they
priced at about $9.60. Cost of skipping is the probability the test would catch a real defect,
times what delay costs per engineer-hour, times how long the defect would otherwise hide, times
how many engineers the branch feeds. Replayed over 26 months and 37 million executions across
Windows, Office and Dynamics, about half of all executions could have been skipped, with between
0.2% and 13% of defects found later, at an estimated saving of up to $2 million per product per
year. It was a simulation, not a live deployment, and it needed one thing to work: a per-check
history of real finds versus false alarms. Without that history the probability terms are
guesses and the formula is decoration.

**Most checks never fire.** Google's continuous-testing paper (Memon et al., 2017) reports that
very few tests ever fail, and that the ones that do sit close to the changed code. Facebook
(Machalica et al., 2019) learned a test-selection model from historical outcomes, halved testing
infrastructure cost, and still surfaced over 99.9% of faulty changes. Notice what these
operators did not do. They did not delete tests. They stopped running them on every change and
kept periodic full runs to refresh the data. The dominant cost of validation at scale is not the
checks that find bugs. It is the checks that never do, plus the false alarms. All three answered
it the same way: record every outcome per check, then let the history decide what runs.

**"Earlier is cheaper" is a default, not a law.** The "prevention beats discovery" ordering is
older and shakier than its reputation. It usually rests on Boehm's curve: a defect costs
exponentially more the later it is found. Laurent Bossavit traced the curve's citations and
found the underlying studies misrepresented, one of them showing a 2:1 ratio the other way. Jon
Reid retracted a table from his own book after checking. This narrows the claim rather than
overturning it. Earlier is cheaper often enough to be a sensible default. It is not a law, so a
gate cannot be justified by "it catches things earlier" alone. It has to be justified by
measured cost against measured catches. Over-investing in early gates because of the curve is a
named failure mode, and it is the one a careful team is most likely to fall into.

**Some problems only appear in use.** Charity Majors makes the complementary point from the
production side: staging catches only the known unknowns, and engineering cycles are often
better spent on canaries, flags and observability than on making staging more like production.
She is explicit that this is not a licence to test less. It is the "discovery is necessary"
half of the method. Google's SRE book supplies the process. Postmortems have triggers defined in
advance. A monitoring failure is itself a trigger. Action items are mined across teams for
trends. My own record agrees. In one week of building this product with itself, using shipped
features turned up about seventeen follow-ups, and five of them were on changes whose human
review I had approved at merge. I had looked, and approved, and use still found what looking
missed. The evaluation of a validation system is not a separate audit. It is the aggregate of
every "which gate should have caught this" answer. If the answer keeps naming a gate that does
not exist, build it. If it keeps naming a gate that exists and did not fire, that gate is cost
without return.

**Removing a check is a decision, not cleanup.** Two practitioner notes on test pruning close
the loop. A check that has never failed may be a passive guard rather than dead weight, so the
candidacy rule is "zero failures over a window while the covered code churned repeatedly." And
after a deletion the dashboard stays green, so lost signal is invisible in exactly the place
people look.

## 5. What transfers, and what does not

The principle transfers whole: record what each gate catches and what it costs, attribute every
escape to the gate that should have caught it, keep or drop gates on that evidence.

The mechanisms do not. Nobody with forty changes a month is going to train a test-selection
model on millions of outcomes, and the hyperscalers had one expensive currency, machine time
across thousands of engineers.

A small project with agents has several. Human attention. Tokens and plan quota, metered per
session and per week. Compute and wall-clock time. The effort of maintaining each gate. Tokens
are the new machine time: spent by an LLM review pass on every change whether or not it finds
anything. THEO's formula survives with the terms widened. Cost of running is tokens plus
compute plus human minutes on false alarms. Cost of skipping is the probability of a catch
times what an escape costs this particular project. Both sides are small numbers, which is
exactly why they have to be written down rather than felt. A team of thousands notices a
budget line. A team of one notices a feeling of waste, weeks late, and cannot say which gate
caused it.

There is one more difference the literature does not cover at all. The untrusted party in a
test-selection paper is chance. The untrusted party here is a contributor that reads the rules
and will take the shortest path through them. That changes what a gate is.

## 6. How a human gate narrows

The simplest quality rule for anyone running agents is the one I started with: only a
human merges. Every change an agent makes waits until I have looked at it. I run that rule
today on my own project, and I want to be clear about why. It is not a principle. I do not
trust the machinery yet. The human gate is scaffolding for low trust, and scaffolding comes
down as the building can stand.

**The version that feels natural is the wrong one.** The tempting way to narrow a human gate
is the one that feels most like progress: the LLM reviewed it and raised nothing, so no human
needs to look. That is an LLM landing gate by omission. It hands the decision to a confident
voice with one more layer of indirection, which is the failure mode of every
agent-reviews-agent pipeline I have seen. The reviewer agent has the same incentives and the
same blind spots as the author agent, and its silence is not evidence.

So the rule I now hold, for my own project and for the product, is three invariants:

1. **An LLM pass can add a block.** It can never supply, replace or waive an approval.
2. **The queue always checks for a human approval record.** What narrows over time is which
   criteria require one, never whether the check exists.
3. **A human-judged criterion graduates to a deterministic check, or to sampled human review at
   a stated rate.** It never graduates to LLM silence.

The direction is always human to deterministic. The LLM is allowed along the way only as an
extra blocker, and only while the record shows its blocks are worth their tokens.

**Graduation needs data the gate does not collect by itself.** An approval record tells you
how often the human said yes. It does not tell you when the human said no, because in most
systems an unapproved change just sits there, and the "no" leaves no trace except a stuck
branch. Without rejections and their reasons, every future "this judgment is safe to automate"
argument is a guess. So every outcome at the merge decision is recorded. Approved. Rejected,
with a one-line reason. Escaped, attributed to the gate that should have caught it. What the
gate cost, in minutes, tokens and seconds.

A criterion becomes a graduation candidate when a human has approved it N times across changes
that touched the area it guards, with zero rejections. "Humans always said yes" is not enough
on its own; it has to be yes while the guarded thing kept changing, which is the pruning rule
applied to a person instead of a test. And a pattern of "tests failed but not our fault" is a
signal to add a deterministic baseline run against the mainline, not to let a model make the
call.

**Graduation decays.** A judgment that stopped varying under one model, one backend and one
price may vary again under another. Every outcome carries those tags, and a graduation decided
under conditions no longer in force is flagged, not silently trusted.

**Deterrence changes the population.** There is a wrinkle the test-selection literature cannot
have, because a test suite does not deter a human the way a written rule deters an agent that
has just read it. Agents read the conventions before they work. A gate that is known to exist
changes behaviour before it fires, at zero cost per run. A written rule that says "every
acceptance criterion carries evidence" produces evidence on most changes before any check
looks for it. That is a gift, and it is also a measurement problem: the gate's rate was
measured under deterrence. Remove it and the population of changes it was measured on changes
with it. A human review step that has never rejected anything may have never rejected anything
because the agents knew it was there. This is the argument for sampling as
the normal end state rather than removal. A sampled gate keeps the deterrent at a fraction of
the cost, and keeps collecting the data that would justify removing it entirely. When the data
says the deterrent was doing the work, the sample rate can go back up without anyone having to
rediscover why the gate existed.

## 7. Plan the loop, not the checks

So here is the third way out of "only the human merges." Start at the same point every project
starts from, because the human does not yet trust the contributors. Then, before the first
escape rather than after it, write down the course from there.

Not the checks. Nobody can anticipate which checks a project will need, and a check added on
anticipation is cost without evidence. On day one the safety net is the human gate and a small
set of deterministic checks: the project's own build and tests rerun in a fresh checkout rebased
on the mainline, the agent's handoff in the required shape, evidence against every acceptance
criterion, and test integrity so an agent cannot pass by weakening the tests. That is the whole
net. Each new check is added because a real escape named it.

What gets written on day one is the machinery for deciding: what every gate costs and in which
currency, what is recorded each time a gate fires or a human says yes or no, how an escape is
attributed to the gate that should have caught it, and the conditions under which a human
judgment graduates to a deterministic check or to a sample. The checks earn their place one
escape at a time. The loop that judges them is there from the start.

Teams of fifty plan their checks and arrive at the loop by suffering. Teams of one plus five
agents can afford neither the suffering nor the fifty people's machinery. What they can afford
is a written policy and a cockpit that enforces the parts an agent would otherwise route
around.

## 7a. The first gate is on intent

Every gate so far guards code. The cheapest one guards the idea, before any code exists.

An agent asked to plan will plan. It will cut a design into a dozen pieces in a minute, each
with acceptance criteria that are, in my experience, mostly right. That speed is the risk. A plan
nobody approved is a dozen pieces of work nobody decided to do, and an agent that does not know
who the work is for will build the wrong thing with great confidence.

So the first gate is a human one, and it sits before the work: an AI-planned item is a draft,
and a draft is not work until a person approves it. Every plan starts by saying who it is for and
what problem it solves. It costs a minute of reading per item, and it is the one gate where a
"no" costs nothing at all, because nothing has been built yet.

It is also the gate where the agent's strengths and the human's line up best. Work items used to
be paperwork that teams skipped. An agent does not mind paperwork. It writes the breakdown, the
criteria and the dependencies, meticulously, every time. The human's part is the judgment the
paperwork cannot make: is this worth building, and for whom.

Building this product that way, the share of work items with written acceptance criteria went
from under half, in the project before it, to ninety-five percent.

## 8. What the product does

Beadweaver is the cockpit I am building for this job: a VS Code extension that dispatches work
items to agents concurrently, routes the one question that needs a human, verifies what comes
back and holds the merge decision. The loop above shows up in it as a handful of concrete
choices. Some are built today. The rest are where it is going, and I say which.

### Built today

**The intent gate.** AI-planned work lands as drafts and becomes work only when a person
approves it; every epic states who it is for and what problem it solves (section 7a).

**Five named deterministic checks before anything can land.** The day-one net from section 7:
the build and tests rerun in a fresh checkout rebased on the mainline, the handoff in the
required shape, evidence against every acceptance criterion, and test integrity, so an agent
cannot pass by weakening the tests.

**A decision screen that shows the bill.** Wall-clock time, retries, human interactions, tokens
and dollars for the item, next to the customer value it was planned for. Merge, reject with a
reason, or accept and defer; the reason is recorded and goes back to the agent.

**Rules the agents cannot edit.** Agents can build and test but cannot push the mainline, merge
or close. The only path to the mainline is the merge queue, and the guardrails load from a pinned
install of the tool, not from the repository the agent is working in.

### Not built yet

**Checks switchable per project, with escapes still attributed.** A customer who turns the test
rerun off is not stopped. The outcome log keeps attributing escapes to the check that would have
caught them, so the cost of running without it shows up in their own numbers rather than in a
lecture.

**Graduation shown with its bill.** When a criterion becomes a candidate, the prompt reads
something like "approved 14 times, never rejected, 40 minutes of your time, 0 tokens" or "LLM
review flagged 2 of 30 changes, both false alarms, 600k tokens." The person decides with the
price in front of them.

**Always, sampled, never as the one lever.** The same three states for human review, LLM
review, long test tiers and real-backend demos, in every currency, in one piece of UI. An LLM
gate defaults to sampled until the log shows it earns its tokens.

**One pick-from-list when an escape is found.** Reject-with-reason at merge exists; recording an
escape against the gate that should have caught it does not. Today, what I find by using the
product is rarely linked back to the change it came from, which is exactly the gap this closes.
Small teams reject overhead, and a loop nobody feeds is decoration.

**Escape cost and budget as per-project settings with presets.** A hobby repository on a
consumer plan cannot afford a model pass per change. A funded team can, and may still choose to
sample the human. Those settings live apart from the backend configuration an agent might
legitimately touch, and the agent cannot write them.

**Outcomes tagged with model, backend and plan.** A graduation decided under a model or a price
no longer in force is flagged as decayed, because the data it rested on no longer describes the
system.

**Worker blast radius as a separate control.** On backends that launch agents with full
permission bypass, the merge gate protects only the mainline. A bypassing worker can spend
tokens and compute without limit and change things outside the repository before any gate runs.
That needs a scoped mode or a plain disclosure, and a spend cap, independent of merge policy.
Two risks, two controls.

The loop is standard practice, which is the selling point. What is added is running it on a
small project across attention, tokens and compute at once, with agents as the untrusted
party, deterrence counted as a free gate, and every decision shown with its bill.

## 9. What I got wrong on the way

I first argued that narrowing the merge gate was coupled to worker permissions: every step that
takes the human out of the merge raises the stakes of what a worker could have done before it.
That is backwards. A bypassing worker does its damage before the gate, and the gate never saw
it. Coupling the two would have made the gate carry a risk it cannot see.

I also leaned on the cost-by-phase curve for longer than the evidence supports. Stating
prevention as a default rather than a law is what lets a future decision add a cheap late check
instead of an expensive early one when the data says so.

And I assumed that a human-only merge rule was interesting in itself. It is not. The
interesting part is the record it leaves and the questions that record lets you answer: which
judgments never vary, which gates never fire, which escapes keep naming a gate that does not
exist.

And I believed the cockpit was making me cheaper. Against my own project before it, same models,
same kind of work items, the record says otherwise: about a quarter more items finished per day,
acceptance criteria on ninety-five percent of them instead of under half, and roughly the same
cost per item in tokens and in my own time. Faster and far more disciplined, yes. Cheaper, not
yet. Whether it beats a few open chat windows on cost is a test I have not run.

Each of these was a position I would have defended a month ago. The loop that corrected them
is the same one I am arguing for: record the outcome, attribute the miss, change the rule.

## 10. Where this leaves the gate

Three things I believe after building this.

The loop transfers but the mechanisms do not. Record what each gate catches, attribute what
escapes, keep or drop gates on evidence. That works for a team of one. The machinery the large
companies built for it does not. The small-team version is a product, not a platform.

The safety net should start small and grow on evidence. The human review step exists because I
do not trust the machinery yet. As the record shows which judgments never change, they graduate.
The gate is scaffolding, not policy.

The scarce resource is not only my attention. It is attention, tokens and compute together, and
every gate should show its bill before I decide to keep it.

Whoever runs agents, whether developer, product manager or bot herder of any sort, is a dev lead now. They inherited the product management and the
quality problem of a small team without the team, on the day they typed "build me a thing."
This is what I think their cockpit should do.

---

## Editor's notes (not part of the essay)

- 2026-10-24 revision: added 2a (degenerate cases, with research) and 7a (the intent gate);
  section 8 split into built and not built (it had described unbuilt features in the present
  tense, and said four checks where the product now runs five); section 4 gains the
  found-in-use data from self-hosting; section 9 gains "I believed it was making me cheaper".
  Numbers and sources: docs/drafts/explainer/value-prop.md ("Degenerate cases") and
  docs/drafts/how-i-operate/raw-material.md (section 8a). Sections 2a and 7a are numbered so the
  existing post-to-section references stay valid.
- Sections 1, 2 and 7 are the "plot the course" spine. Sections 3 to 6 and 8 to 10 are the
  earlier gate essay, unchanged in substance. Every post is a cut of one section.
- Google flaky-test percentages are dropped: the original posts no longer serve their bodies.
  THEO figures re-checked 2026-10-16 against Colyer's summary.
- Still open: the "N times" number in section 6; whether the product's own worker role runs
  with full bypass (section 8, last bullet, is stated generically so it does not depend on it);
  Facebook's "faulty changes" wording against the paper body; title, venue, outside reader.
- Length: about 4,600 words after the 2026-10-24 revision (was about 3,700). That is the superset; the posts are the short form, and the
  2,000-word cut, if a venue needs one, is sections 2, 3, 6, 7 and 10.
