import { FakeRepo } from '../fakes/fakeRepo';
import { localMainGitContract } from './localMainGit.contract';

// The in-memory fake: runs in the unit tier, under the process guard.
localMainGitContract('in-memory fake', () => new FakeRepo());
