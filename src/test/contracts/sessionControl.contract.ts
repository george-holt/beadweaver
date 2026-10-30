import * as assert from 'assert';
import { SessionControl } from '../../backend/types';

/**
 * The session control contract (bw-smgt.4): what a view is entitled to expect of `SessionControl`'s
 * four verbs -- list, attach, stop and message -- run against the in-memory fake
 * (`sessionControl.fake.test.ts`, unit tier) and against the real Lite implementation,
 * `SessionRegistry` (`src/test/suite/dispatch/sessionControl.test.ts`, also unit tier: it needs no
 * real VS Code window, the same fake terminal doubles `sessions.test.ts` already uses).
 * Modelled on the backend contract (`backend.contract.ts`).
 */
export interface SessionControlWorld {
  readonly sessions: SessionControl;
  /** Start a live session for `beadId` with a terminal: attachable, and reachable by `message`. */
  openAttachable(beadId: string): void;
  /**
   * Start a live session for `beadId` with no terminal (background/headless): not attachable, not reachable by `message`.
   * Absent for a backend that has no headless sessions (Lite since bw-eptd.7: every session is a terminal); the
   * scenarios then check only what they can.
   */
  openHeadless?(beadId: string): void;
  /** Whether `attach` actually brought `beadId`'s session to the front (a world-specific "shown" signal). */
  wasBroughtForward(beadId: string): boolean;
  /** Text actually delivered into `beadId`'s live session via `message`, in order. */
  received(beadId: string): string[];
  /** Whether `stop` actually tore down `beadId`'s underlying session (terminal disposed / process killed). */
  wasTornDown(beadId: string): boolean;
  dispose(): void;
}

export interface ContractScenario {
  title: string;
  run(world: SessionControlWorld): Promise<void>;
}

export function sessionControlContract(label: string, setup: () => SessionControlWorld): void {
  suite(`session control contract: ${label}`, () => {
    for (const scenario of sessionControlScenarios) {
      test(scenario.title, async () => {
        // asserts: does not throw -- each scenario's `run` carries its own assertions
        const world = setup();
        try {
          await scenario.run(world);
        } finally {
          world.dispose();
        }
      });
    }
  });
}

/** The scenarios as data, run against every world. */
export const sessionControlScenarios: ContractScenario[] = [
  {
    title: 'list reports every live session with its attachability, and drops one once it is stopped',
    run: async (world) => {
      world.openAttachable('bw-a');
      world.openHeadless?.('bw-b');
      const list = await world.sessions.list();
      const headless = world.openHeadless ? ['bw-b'] : [];
      assert.deepStrictEqual(new Set(list.map((s) => s.beadId)), new Set(['bw-a', ...headless]));
      assert.strictEqual(list.find((s) => s.beadId === 'bw-a')?.attachable, true, 'a session with a terminal is attachable');
      if (world.openHeadless) {
        assert.strictEqual(list.find((s) => s.beadId === 'bw-b')?.attachable, false, 'a headless session is not attachable');
      }
      await world.sessions.stop('bw-a');
      assert.deepStrictEqual((await world.sessions.list()).map((s) => s.beadId), headless, 'a stopped session is no longer listed');
    },
  },
  {
    title: 'attach brings an attachable session to the front',
    run: async (world) => {
      world.openAttachable('bw-a');
      const r = await world.sessions.attach('bw-a');
      assert.deepStrictEqual(r, { attached: true });
      assert.strictEqual(world.wasBroughtForward('bw-a'), true);
    },
  },
  {
    title: 'attach refuses a headless session as not-attachable, and an unknown bead as no-session',
    run: async (world) => {
      if (world.openHeadless) {
        world.openHeadless('bw-b');
        const r1 = await world.sessions.attach('bw-b');
        assert.strictEqual(r1.attached, false);
        assert.strictEqual(r1.attached === false ? r1.reason : undefined, 'not-attachable');
      }
      const r2 = await world.sessions.attach('bw-none');
      assert.strictEqual(r2.attached, false);
      assert.strictEqual(r2.attached === false ? r2.reason : undefined, 'no-session');
    },
  },
  {
    title: 'message delivers text into an attachable session',
    run: async (world) => {
      world.openAttachable('bw-a');
      const r = await world.sessions.message('bw-a', 'hello');
      assert.deepStrictEqual(r, { sent: true });
      assert.deepStrictEqual(world.received('bw-a'), ['hello']);
    },
  },
  {
    title: 'message refuses a headless session as not-interactive, and an unknown bead as no-session',
    run: async (world) => {
      if (world.openHeadless) {
        world.openHeadless('bw-b');
        const r1 = await world.sessions.message('bw-b', 'hi');
        assert.strictEqual(r1.sent, false);
        assert.strictEqual(r1.sent === false ? r1.reason : undefined, 'not-interactive');
      }
      const r2 = await world.sessions.message('bw-none', 'hi');
      assert.strictEqual(r2.sent, false);
      assert.strictEqual(r2.sent === false ? r2.reason : undefined, 'no-session');
    },
  },
  {
    title: 'stop tears down a live session, attachable or headless, and it no longer appears in list',
    run: async (world) => {
      world.openAttachable('bw-a');
      world.openHeadless?.('bw-b');
      const r1 = await world.sessions.stop('bw-a');
      assert.deepStrictEqual(r1, { stopped: true });
      assert.strictEqual(world.wasTornDown('bw-a'), true);
      if (world.openHeadless) {
        const r2 = await world.sessions.stop('bw-b');
        assert.deepStrictEqual(r2, { stopped: true });
        assert.strictEqual(world.wasTornDown('bw-b'), true);
      }
      assert.deepStrictEqual(await world.sessions.list(), []);
    },
  },
  {
    title: 'stop refuses a bead with no live session',
    run: async (world) => {
      const r = await world.sessions.stop('bw-none');
      assert.strictEqual(r.stopped, false);
      assert.strictEqual(r.stopped === false ? r.reason : undefined, 'no-session');
    },
  },
];
