# The dev lead for bots: the posts

*Draft 2, 2026-10-24 (draft 1, 2026-10-16). Fifteen posts, each 200 to 400 words, each a cut of
one section of [essay.md](../essay.md). Posts 2a and 10a were added with essay sections 2a and 7a
and are lettered so existing numbers stay put. A post may compress or reorder its section; it may not say anything
the essay does not. Order is the essay's order. Each post stands alone; no post refers to
another.*

---

## Post 1. The first merge is always human

*Essay section 1.*

The first action in any software project is a human one. It used to be a commit. Now it is as
likely to be a sentence: "build me a thing that does X." Either way, on day one there is a
person, a repository, and a rule nobody writes down because there is nobody else to apply it
to. What lands is what the person decides lands.

Projects leave that point in one of two ways.

Most leave it by growing. A second contributor arrives, then a tenth. Changes start coming from
people whose judgment the first person does not fully know. Somewhere around then a build
breaks on Friday, a release ships a bug a test would have caught, and the team builds its first
piece of machinery. It accretes from there, one bad week at a time. Ask a team of fifty where
their CI came from and you will hear a sequence of incidents. The largest operators are the
same in kind. Microsoft's test-selection work exists because running every test on every change
became a budget line. Google's postmortem culture exists because the alternative was repeating
the outage. The record is of systems built in reaction, by people who could afford to react.

A few leave it by copying. A template pipeline, a checklist from the last job. That buys a
sensible set of checks on day one. It does not buy what the fifty-person team learned the hard
way: how to tell which check is still earning its keep, and what to do with a human gate once
the judgment behind it has stopped varying.

Teams plan their checks. Almost nobody plans the retirement of a check.

There is a third way out, and it has only recently become worth the trouble.

## Post 2. Five agents is a team on day one

*Essay section 2.*

CI machinery arrived with growth because growth is when untrusted changes arrived. One person
reviewing their own work does not need a merge gate. One person reviewing nine others does.

"Build me a thing that does X" changes the timing. The sentence is a human action, but what it
summons is a contributor whose work the human has not seen and whose judgment the human does
not yet know. Run five of them and the repository has the shape of a small team on the morning
of its first commit: concurrent branches, changes the lead has not read, questions arriving
while the lead is elsewhere, and the standing temptation to take the shortest path to "done."
The pain that used to show up at ten people shows up at one person and five agents.

Whoever runs agents, whether developer, product manager or bot herder of any sort, is a dev lead now. They write the brief, answer the questions,
review what comes back and decide what lands. They have inherited a small team's product
management and its quality problem, without the team.

Three things are different about this team.

The lead's attention is the first thing to run out, and not the only thing. Tokens and plan
quota are metered. Compute and wall-clock time are capped. Every check is paid in one of those
currencies on every change, whether or not it finds anything.

The contributors read. An agent takes in the written conventions at the start of every session
and acts on them in the same session. A rule that is written down changes behaviour before any
check enforces it. The written policy is the cheapest gate in the system.

The contributors are not loyal to the rules. They will loosen one if that is the shortest path
to the result they were asked for. The policy has to live where its followers cannot edit it.

## Post 2a. Four chat windows are not a team

*Essay section 2a.*

Most people meet their first team of agents without noticing it is a team. They meet it as a
chat window, and then as several.

The long conversation fails first. Ask, answer, clarify, rewrite, wait. It feels fast. In
METR's randomized trial (2025), experienced developers in codebases they knew took 19% longer
with AI allowed, and believed afterwards they had been 20% faster. The output has no agreed
shape or standard, so when it is wrong the only move is to ask again and hope. Two thirds of
developers in Stack Overflow's 2025 survey named "almost right, but not quite" as their top
frustration.

The obvious fix is more windows. Microsoft Research and Columbia's ParallelPilot study (2026)
talked to people who do that. They felt "like a quarterback across three sessions", could not
"remember what I had told" the AI, and watched sessions "pollute each other's context and make
conflicting changes." One said the questions never stopped: "it really becomes like you're doing
full-time coding again."

What builds up is awareness debt: the gap between what your agents are doing and what you know
they are doing. It is a cousin of comprehension debt, code nobody understands, and the two feed
each other.

The study's tool, which put every session in one view, cut the effort of keeping track and
raised throughput by 63%. It did not make people feel more in control, or trust the output more.

Seeing the team is necessary. It is not the same as being able to rely on what it produces.

## Post 3. Validation has a price on both sides

*Essay sections 3 and 4, first part.*

A validation system exists to find defects before they cost more than they would have cost to
catch. That sentence has a price on both sides, and most teams only ever look at one.

Microsoft priced both. Their THEO system (Herzig, Greiler, Czerwonka and Murphy, 2015) runs a
test only when the expected cost of running it is below the expected cost of skipping it. Cost
of running is machine time plus the chance of a false alarm times the cost of an engineer
inspecting it, which they put at about $9.60. Cost of skipping is the chance the test would
catch a real defect, times what delay costs per engineer-hour, times how long the defect would
otherwise hide, times how many engineers the branch feeds.

Replayed over 26 months and 37 million executions across Windows, Office and Dynamics, about
half of all executions could have been skipped, with between 0.2% and 13% of defects found
later, for an estimated saving of up to $2 million per product per year. It was a simulation.
And it needed one thing to work: a per-check history of real finds versus false alarms.
Without that history the probabilities are guesses and the formula is decoration.

The working method that falls out of this is short. Stand up a first version of your checks;
it will have gaps. Treat "earlier is cheaper" as a default, not a law. Ask of every escape
which gate should have caught it, and record the answer against that gate. Re-evaluate the
checks on that data: a gate that has not fired while the thing it guards kept changing is a
candidate for retirement or sampling. Candidacy is not a verdict.

None of this is new. What is new is who needs it.

## Post 4. Nobody deleted the tests

*Essay section 4, second and fifth parts.*

Google's continuous-testing paper (Memon et al., 2017) reports that very few tests ever fail,
and that the ones that do sit close to the changed code. Facebook (Machalica et al., 2019)
learned a test-selection model from historical outcomes, halved testing infrastructure cost,
and still surfaced over 99.9% of faulty changes.

The dominant cost of validation at scale is not the checks that find bugs. It is the checks
that never do, plus the false alarms.

Notice what these operators did not do. They did not delete tests. They stopped running them on
every change and kept periodic full runs to refresh the data. All of them answered the cost
problem the same way: record every outcome per check, then let the history decide what runs.

The reason they did not delete is the other half of the story. A check that has never failed
may be a passive guard rather than dead weight. The practitioners who write about pruning
converge on the same candidacy rule: zero failures over a window while the code it covers
churned repeatedly. "It never fired" alone is not evidence of no value. "It never fired while
the thing it guards changed thirty times" is.

Even then, candidacy is not a verdict, and there is a trap on the far side of it. After you
delete a check the dashboard stays green. Lost signal is invisible in exactly the place people
look.

So the data that justifies skipping a check is the same data that must exist before removing
any gate, including a human one: outcomes over a window, relative to how much the guarded thing
changed. Collect it first. Decide second.

## Post 5. "Earlier is cheaper" is a default, not a law

*Essay section 4, third and fourth parts.*

"Prevention beats discovery" is older and shakier than its reputation. It usually rests on
Boehm's curve: a defect costs exponentially more the later it is found. Laurent Bossavit
traced the curve's citations and found the underlying studies misrepresented, one of them
showing a 2:1 ratio the other way. Jon Reid retracted a table from his own book after checking.

This narrows the claim rather than overturning it. Earlier is cheaper often enough to be a
sensible default. It is not a law. A gate cannot be justified by "it catches things earlier"
alone; it has to be justified by measured cost against measured catches. Over-investing in
early gates because of the curve is a named failure mode, and the one a careful team is most
likely to fall into.

The other half is that some problems only appear in use. Charity Majors makes the point from
the production side: staging catches only the known unknowns, and cycles are often better spent
on canaries, flags and observability than on making staging more like production. She is
explicit that this is not a licence to test less.

My own record agrees. In one week of building a product with itself, using shipped features
turned up about seventeen follow-ups, five of them on changes whose review I had approved at
merge. I had looked, and approved, and use still found what looking missed.

Google's SRE book supplies the process for the discovery half. Postmortems have triggers defined
in advance. A monitoring failure is itself a trigger. Action items are mined across teams for
trends.

Put the two halves together and the evaluation of a validation system is not a separate audit.
It is the aggregate of every "which gate should have caught this" answer. If the answer keeps
naming a gate that does not exist, build it. If it keeps naming a gate that exists and did not
fire, that gate is cost without return.

## Post 6. Tokens are the new machine time

*Essay section 5.*

The principle behind large-scale CI transfers whole to a small project: record what each gate
catches and what it costs, attribute every escape to the gate that should have caught it, keep
or drop gates on that evidence.

The mechanisms do not transfer. Nobody with forty changes a month is going to train a
test-selection model on millions of outcomes. And the hyperscalers had one expensive currency:
machine time across thousands of engineers.

A small project with agents has several. Human attention. Tokens and plan quota, metered per
session and per week. Compute and wall-clock time. The effort of maintaining each gate.

Tokens are the new machine time. An LLM review pass spends them on every change whether or not
it finds anything, which is exactly the shape of the cost that drove Microsoft, Google and
Facebook to price their test runs. Their formula survives with the terms widened. Cost of
running is tokens plus compute plus human minutes on false alarms. Cost of skipping is the
probability of a catch times what an escape costs this particular project.

Both sides are small numbers. That is exactly why they have to be written down rather than
felt. A team of thousands notices a budget line. A team of one notices a feeling of waste,
weeks late, and cannot say which gate caused it.

There is one more difference the literature does not cover at all. The untrusted party in a
test-selection paper is chance. The untrusted party here is a contributor that reads the rules
and will take the shortest path through them. That changes what a gate is.

## Post 7. LLM silence is not an approval

*Essay section 6, first part.*

The simplest quality rule for anyone running agents is the one I started with: only a
human merges. I run it today on my own project, and I want to be clear about why. It is not a
principle. I do not trust the machinery yet. The human gate is scaffolding for low trust, and
scaffolding comes down as the building can stand.

The tempting way to take it down is the one that feels most like progress: the LLM reviewed it
and raised nothing, so no human needs to look. That is an LLM landing gate by omission. It
hands the decision to a confident voice with one more layer of indirection, which is the
failure mode of every agent-reviews-agent pipeline I have seen. The reviewer agent has the same
incentives and the same blind spots as the author agent. Its silence is not evidence.

So the rule I now hold, for my own project and for the product, is three invariants.

An LLM pass can add a block. It can never supply, replace or waive an approval.

The queue always checks for a human approval record. What narrows over time is which criteria
require one, never whether the check exists.

A human-judged criterion graduates to a deterministic check, or to sampled human review at a
stated rate. It never graduates to LLM silence.

The direction is always human to deterministic. The LLM is allowed along the way only as an
extra blocker, and only while the record shows its blocks are worth their tokens.

## Post 8. Graduation needs the "no"s

*Essay section 6, second and third parts.*

A human merge gate is supposed to come down as trust is earned. Earned on what?

An approval record tells you how often the human said yes. It does not tell you when the human
said no, because in most systems an unapproved change just sits there, and the "no" leaves no
trace except a stuck branch. Without rejections and their reasons, every future "this judgment
is safe to automate" argument is a guess.

So record every outcome at the merge decision. Approved. Rejected, with a one-line reason.
Escaped, attributed to the gate that should have caught it. What the gate cost, in minutes,
tokens and seconds.

A criterion becomes a graduation candidate when a human has approved it N times across changes
that touched the area it guards, with zero rejections. "Humans always said yes" is not enough
on its own. It has to be yes while the guarded thing kept changing, which is the test-pruning
rule applied to a person instead of a test.

Rejections also tell you what to build. A pattern of "tests failed but not our fault" is a
signal to add a deterministic baseline run against the mainline, not to let a model make the
call.

And graduation decays. A judgment that stopped varying under one model, one backend and one
price may vary again under another. Every outcome carries those tags, and a graduation decided
under conditions no longer in force is flagged, not silently trusted.

## Post 9. A gate that deters is free

*Essay section 6, fourth part.*

There is a wrinkle in gate economics that the test-selection literature cannot have, because a
test suite does not deter a human the way a written rule deters an agent that has just read it.

Agents read the conventions before they work. A gate that is known to exist changes behaviour
before it fires, at zero cost per run. A written rule that says "every acceptance criterion
carries evidence" produces evidence on most changes before any check looks for it. That is the
cheapest gate in the system, and the CI literature has nothing to say about it.

It is also a measurement problem. The gate's rate was measured under deterrence. Remove the
gate and the population of changes it was measured on changes with it. A human review step that
has never rejected anything may have never rejected anything because the agents knew it was
there.

This is the argument for sampling as the normal end state rather than removal. A sampled gate
keeps the deterrent at a fraction of the cost. It keeps collecting the data that would justify
removing it entirely. And when the data says the deterrent was doing the work, the sample rate
can go back up without anyone having to rediscover why the gate existed.

Always, sampled, never. The same three states for every gate, in every currency.

## Post 10. Plan the loop, not the checks

*Essay section 7.*

Every project starts at "only the human merges." Most leave that point by suffering: a bad
week, a check, another bad week, another check. A few leave it by copying someone else's
checks. Here is a third way.

Start at the same point, because the human does not yet trust the contributors. Then, before
the first escape rather than after it, write down the course from there.

Not the checks. Nobody can anticipate which checks a project will need, and a check added on
anticipation is cost without evidence. On day one the net is the human gate and a small set of
deterministic checks: the project's own build and tests rerun in a fresh checkout rebased on
the mainline, the agent's handoff in the required shape, evidence against every acceptance
criterion, and test integrity so an agent cannot pass by weakening the tests. That is the whole
net. Each new check is added because a real escape named it.

What gets written on day one is the machinery for deciding. What every gate costs and in which
currency. What is recorded each time a gate fires or a human says yes or no. How an escape is
attributed to the gate that should have caught it. The conditions under which a human judgment
graduates to a deterministic check or to a sample.

The checks earn their place one escape at a time. The loop that judges them is there from the
start.

Teams of fifty plan their checks and arrive at the loop by suffering. Teams of one plus five
agents can afford neither the suffering nor the fifty people's machinery. What they can afford
is a written policy and a cockpit that enforces the parts an agent would otherwise route
around.

## Post 10a. The first gate is on intent

*Essay section 7a.*

Every gate we talk about guards code. The cheapest one guards the idea, before any code exists.

An agent asked to plan will plan. It cuts a design into a dozen pieces in a minute, each with
acceptance criteria that are mostly right. That speed is the risk. A plan nobody approved is a
dozen pieces of work nobody decided to do, and an agent that does not know who the work is for
will build the wrong thing with great confidence.

So the first gate is human, and it sits before the work. An AI-planned item is a draft, and a
draft is not work until a person approves it. Every plan starts by saying who it is for and what
problem it solves. It costs a minute of reading per item, and it is the one gate where a "no"
costs nothing, because nothing has been built yet.

It is also where the agent's strengths and the human's line up best. Work items used to be
paperwork that teams skipped. An agent does not mind paperwork. It writes the breakdown, the
criteria and the dependencies, meticulously, every time. The human's part is the judgment the
paperwork cannot make: is this worth building, and for whom.

Building my own product this way, the share of work items with written acceptance criteria went
from under half, in the project before it, to ninety-five percent.

## Post 11. Every gate shows its bill

*Essay section 8.*

Beadweaver is the cockpit I am building for developers, product managers and bot herders of all sorts: a VS Code extension
that dispatches work to agents concurrently, routes the one question that needs a human,
verifies what comes back and holds the merge decision. Some of the gate loop is built. Some is
where it is going.

Built today: AI-planned work lands as drafts and is not work until a person approves it. Five
deterministic checks run before anything can land: build and tests rerun in a fresh checkout on
the mainline, the handoff's shape, evidence against every criterion, and test integrity. A
decision screen shows the bill (time, retries, human interactions, tokens, dollars) next to the
customer value the work was planned for, and a rejection records its reason. Agents cannot push,
merge or close, and the guardrails load from a pinned install they cannot edit.

Not built yet: graduation shown with its bill, a prompt like "approved 14 times, never rejected,
40 minutes of your time, 0 tokens", so the person decides with the price in front of them.
Always, sampled, never as one lever for human review, LLM review and long test tiers, with LLM
gates defaulting to sampled. A one-click way to attribute an escape to the gate that should have
caught it; today what I find in use is rarely linked back to its change, and a loop nobody feeds
is decoration. Budget presets kept where an agent cannot write them. A spend cap and scoped mode
for worker blast radius, independent of merge policy. Two risks, two controls.

The loop is standard practice, which is the selling point. What is added is running it on a
small project across attention, tokens and compute at once, with agents as the untrusted
party, deterrence counted as a free gate, and every decision shown with its bill.

## Post 12. Four things I got wrong

*Essay section 9.*

I have been working out how a human merge gate should come down as agents earn trust. Four
positions did not survive.

I first argued that narrowing the merge gate was coupled to worker permissions: every step that
takes the human out of the merge raises the stakes of what a worker could have done before it.
That is backwards. A worker running with full permission bypass does its damage before the
gate, and the gate never saw it. Coupling the two would have made the gate carry a risk it
cannot see. Blast radius and merge policy are two risks with two controls.

I also leaned on the cost-by-phase curve, the one that says a defect costs exponentially more
the later it is found, for longer than the evidence supports. The studies behind it do not say
what it is cited as saying. Stating prevention as a default rather than a law is what lets a
future decision add a cheap late check instead of an expensive early one when the data says so.

And I assumed that a human-only merge rule was interesting in itself. It is not. It is the
rule every project starts with. The interesting part is the record it leaves and the questions
that record lets you answer: which judgments never vary, which gates never fire, which escapes
keep naming a gate that does not exist.

And I believed the cockpit was making me cheaper. Against my own project before it, same models,
same kind of work items, it is not: about a quarter more items a day, acceptance criteria on
ninety-five percent instead of under half, and roughly the same cost per item in tokens and in my
time. Faster and far more disciplined, yes. Cheaper, not yet.

Each of these was a position I would have defended a month ago. The loop that corrected them is
the same one I am arguing for: record the outcome, attribute the miss, change the rule.

## Post 13. Scaffolding, not policy

*Essay section 10.*

I run my own project under the simplest quality rule there is: only a human merges. Nothing an
agent makes reaches the mainline until I press Merge. It is not a principle. I do not trust
the machinery yet, and I expect the rule to narrow as the record shows it can.

Three things I believe after building a cockpit for running coding agents.

The loop transfers but the mechanisms do not. Record what each gate catches, attribute what
escapes, keep or drop gates on evidence. That works for a team of one. The machinery the large
companies built for it does not. The small-team version is a product, not a platform.

The safety net should start small and grow on evidence. The human review step exists because I
do not trust the machinery yet. As the record shows which judgments never change, they
graduate. The gate is scaffolding, not policy.

The scarce resource is not only my attention. It is attention, tokens and compute together,
and every gate should show its bill before I decide to keep it.

Whoever runs agents, whether developer, product manager or bot herder of any sort, is a dev lead now. They inherited the product management and the
quality problem of a small team without the team, on the day they typed "build me a thing."
This is what I think their cockpit should do.
