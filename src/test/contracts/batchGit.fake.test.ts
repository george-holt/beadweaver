import { FakeRepo } from '../fakes/fakeRepo';
import { batchGitContract } from './batchGit.contract';

// The in-memory fake: runs in the unit tier, under the process guard.
batchGitContract('in-memory fake', () => new FakeRepo());
