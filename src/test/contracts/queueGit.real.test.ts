import { queueGitContract } from './queueGit.contract';
import { realWorld } from './realWorld';

// Real git: integration tier only (the unit tier selects *.fake.test.js from this folder; see suite/index.ts).
queueGitContract('real git adapter', realWorld);
