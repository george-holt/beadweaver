import { FakeRepo } from '../fakes/fakeRepo';
import { mergeRevertGitContract } from './mergeRevertGit.contract';

// The in-memory fake: runs in the unit tier, under the process guard.
mergeRevertGitContract('in-memory fake', () => new FakeRepo());
