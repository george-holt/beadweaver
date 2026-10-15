import { FakeSessionControl } from '../fakes/fakeSessionControl';
import { sessionControlContract } from './sessionControl.contract';

// The in-memory fake: runs in the unit tier, under the process guard.
sessionControlContract('in-memory fake', () => {
  const fake = new FakeSessionControl();
  return {
    sessions: fake,
    openAttachable: (id) => fake.open(id, true),
    openHeadless: (id) => fake.open(id, false),
    wasBroughtForward: (id) => fake.focusedCount(id) > 0,
    received: (id) => fake.sentTo(id),
    wasTornDown: (id) => fake.wasTornDown(id),
    dispose: () => {},
  };
});
