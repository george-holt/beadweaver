import * as assert from 'assert';
import { findMisplacedMedia } from '../../../dispatch/mediaRule';
import { parseProjectSettings } from '../../../settings/projectSettings';
import { resolveSettings } from '../../../settings/settingsLayers';

// bw-vbsy.4: the media rule's list and what it counts. The real-git run is src/test/integration/mediaRuleGit.test.ts.
const added = (p: string) => ({ path: p, status: 'added' as const });

suite('media rule', () => {
  test('media rule: media outside the allowed folders is named, in every extension the rule covers', () => {
    const files = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'wav', 'mp3', 'mp4', 'webm'].map((e) => added(`docs/demos/x/f.${e}`));
    assert.strictEqual(findMisplacedMedia(files).length, 9);
    assert.deepStrictEqual(findMisplacedMedia([added('docs/demos/x/SHOT.PNG'), added('a\\b\\c.gif')]), ['docs/demos/x/SHOT.PNG', 'a/b/c.gif']);
  });

  test('media rule: allowed folders, fixture folders and the film sources pass', () => {
    const ok = ['docs/images/x.png', 'docs/design/a/b.png', 'resources/logo.png', 'media/x.mp4', 'docs/demos/flagship/take-1/a.png', 'docs/demos/explainer/n.wav', 'src/test/fixtures/a.png', 'video/fixture/a.mp4'];
    assert.deepStrictEqual(findMisplacedMedia(ok.map(added)), []);
  });

  test('media rule: only an added file counts; a modified or deleted one never fails the branch', () => {
    const files = [{ path: 'docs/demos/old/a.png', status: 'modified' as const }, { path: 'docs/demos/old/b.png', status: 'deleted' as const }, added('README.md'), added('src/a.ts')];
    assert.deepStrictEqual(findMisplacedMedia(files), []);
  });

  test('media rule: the mediaFolders setting adds folders, and a repo file cannot set it', () => {
    assert.deepStrictEqual(findMisplacedMedia([added('shots/a.png'), added('shotsx/b.png')], ['shots']), ['shotsx/b.png']);
    assert.deepStrictEqual(parseProjectSettings({ mediaFolders: ['shots', 1, ''] }).mediaFolders, ['shots']);
    const r = resolveSettings({ repo: { mediaFolders: ['everything'] }, local: { mediaFolders: ['shots'] } });
    assert.deepStrictEqual(r.settings.mediaFolders, ['shots']);
    const repoOnly = resolveSettings({ repo: { mediaFolders: ['everything'] } });
    assert.deepStrictEqual(repoOnly.settings.mediaFolders, []);
  });
});
