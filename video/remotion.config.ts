import { Config } from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
// Serves fixtures/ at staticFile()'s root, so FootagePreview can point at
// fixtures/test-3840x2100.mp4 via a URL Footage's existence check can fetch.
Config.setPublicDir('fixtures');
