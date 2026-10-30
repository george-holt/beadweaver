import * as assert from 'assert';
import { Issue } from '../../backend/types';
import { FakeIssueBackend } from '../fakes/fakeBackend';
import { backendScenarios } from './backend.contract';

/**
 * bw-auda.2 criterion (c): the contract is only worth having if a fake that drifts from bd fails it.
 * Each subclass changes ONE behaviour of an otherwise-correct fake and names the contract scenario(s)
 * that must catch it. Modelled on `queueGitDrift.fake.test.ts` (bw-qhru.5).
 */

/** bw-rdcs.14 regression: stores a numeric/boolean-looking value typed, instead of preserving the string. */
class StoresMetadataTyped extends FakeIssueBackend {
  async setMetadata(id: string, key: string, value: string): Promise<void> {
    const issue = this.get(id);
    const looksTyped = value === 'true' || value === 'false' || (value.trim() !== '' && Number.isFinite(Number(value)));
    issue.metadata = { ...issue.metadata, [key]: looksTyped ? (JSON.parse(value) as unknown) : value };
  }
}

/** Drops the epic/decision type exclusion that `bd ready --exclude-type=epic,decision` applies. */
class ReadyIncludesEpicsAndDecisions extends FakeIssueBackend {
  async ready(): Promise<Issue[]> {
    const all = await this.list();
    const open = new Map(all.filter((i) => i.status !== 'closed').map((i) => [i.id, i] as const));
    const blocked = (issue: Issue, seen: Set<string>): boolean => {
      if (seen.has(issue.id)) {
        return false;
      }
      seen.add(issue.id);
      if (issue.dependencies.some((d) => d.type === 'blocks' && open.has(d.dependsOnId))) {
        return true;
      }
      const parent = issue.parent !== undefined ? open.get(issue.parent) : undefined;
      return parent !== undefined && blocked(parent, seen);
    };
    return all.filter((i) => i.status === 'open' && !blocked(i, new Set()));
  }
}

/** bw-mmvr regression: a bead's blockers are only its own, not its open parent's. */
class ReadyIgnoresParentBlockers extends FakeIssueBackend {
  async ready(): Promise<Issue[]> {
    const all = await this.list();
    const open = new Set(all.filter((i) => i.status !== 'closed').map((i) => i.id));
    const blockedOwn = (issue: Issue) => issue.dependencies.some((d) => d.type === 'blocks' && open.has(d.dependsOnId));
    return all.filter((i) => i.status === 'open' && !['epic', 'decision'].includes(i.issueType) && !blockedOwn(i));
  }
}

/** bw-anju regression: truncates at bd's documented (but not actually enforced) default of 50. */
class ListTruncatesAt50 extends FakeIssueBackend {
  async list(): Promise<Issue[]> {
    return (await super.list()).slice(0, 50);
  }
}

/** addLabel accepted but changed nothing. */
class AddLabelIsANoop extends FakeIssueBackend {
  async addLabel(): Promise<void> {}
}

/** setStatus accepted but changed nothing. */
class SetStatusIsANoop extends FakeIssueBackend {
  async setStatus(): Promise<void> {}
}

const drifts: { drift: string; make(): FakeIssueBackend; caught: RegExp; expectFailures: number }[] = [
  { drift: 'setMetadata stores typed values instead of their string form', make: () => new StoresMetadataTyped(), caught: /^setMetadata of "(0|1|12345678|1e5|true)"/, expectFailures: 5 },
  { drift: 'ready() stops excluding epic and decision types', make: () => new ReadyIncludesEpicsAndDecisions(), caught: /excludes epic and decision types/, expectFailures: 1 },
  { drift: "ready() ignores an open parent's blockers", make: () => new ReadyIgnoresParentBlockers(), caught: /omits a child whose open parent is blocked/, expectFailures: 1 },
  { drift: "list() truncates at bd's documented default of 50", make: () => new ListTruncatesAt50(), caught: /list\(\) is not truncated/, expectFailures: 1 },
  { drift: 'addLabel is a no-op', make: () => new AddLabelIsANoop(), caught: /addLabel then removeLabel/, expectFailures: 1 },
  { drift: 'setStatus is a no-op', make: () => new SetStatusIsANoop(), caught: /status transitions dispatch uses/, expectFailures: 1 },
];

suite('Backend contract catches a drifting fake (bw-auda.2)', () => {
  for (const { drift, make, caught, expectFailures } of drifts) {
    test(`${drift}: the contract fails ${caught}`, async () => {
      const failures: string[] = [];
      for (const scenario of backendScenarios) {
        try {
          await scenario.run(make());
        } catch {
          failures.push(scenario.title);
        }
      }
      assert.strictEqual(
        failures.filter((t) => caught.test(t)).length,
        expectFailures,
        `expected ${expectFailures} failure(s) matching ${caught}; failed: ${JSON.stringify(failures)}`,
      );
    });
  }

  test('the unmodified fake passes every scenario (the control for the cases above)', async () => {
    const failures: string[] = [];
    for (const scenario of backendScenarios) {
      try {
        await scenario.run(new FakeIssueBackend());
      } catch (e) {
        failures.push(`${scenario.title}: ${(e as Error).message}`);
      }
    }
    assert.deepStrictEqual(failures, []);
  });
});
