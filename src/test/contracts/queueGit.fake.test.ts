import { FakeRepo } from '../fakes/fakeRepo';
import { queueGitContract } from './queueGit.contract';

// The in-memory fake: runs in the unit tier, under the process guard.
queueGitContract('in-memory fake', () => new FakeRepo());
