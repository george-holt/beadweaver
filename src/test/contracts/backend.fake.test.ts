import { FakeIssueBackend } from '../fakes/fakeBackend';
import { backendContract } from './backend.contract';

// The in-memory fake: runs in the unit tier, under the process guard.
backendContract('in-memory fake', () => ({ backend: new FakeIssueBackend(), dispose: () => {} }));
