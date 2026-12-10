import type { FolderState } from '../../src/backend/folderState';

/**
 * The strip's welcome for a folder that is not set up (bw-feqw). Both sidebar views are webviews, so package.json
 * `viewsWelcome` cannot render here. Nothing opens uninvited: the button is the only way to the setup page.
 */
export function SetupWelcome({ state, onSetup }: { state: FolderState; onSetup: () => void }) {
  if (state === 'ready') {
    return null;
  }
  if (state === 'nonempty-no-git') {
    return <p class="note setup-welcome">This folder has files but no git history. Setting up an existing folder like this is not supported yet.</p>;
  }
  return (
    <div class="setup-welcome" role="region" aria-label="Set up Beadweaver">
      <p class="note">This folder isn't set up for Beadweaver yet.</p>
      <button type="button" class="search-button" onClick={onSetup}>Set up this folder</button>
    </div>
  );
}
